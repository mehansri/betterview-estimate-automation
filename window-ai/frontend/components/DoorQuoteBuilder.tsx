"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  appendCustomerEstimateLines,
  createTemplate,
  deleteTemplate,
  fetchTemplates,
  MAX_PRICE_INCREASE_PERCENT,
  SavedTemplate,
  CustomerEstimate,
  CustomerEstimateDraft,
  CommercialSettings,
  CustomerDoorOpening,
  DiscountLimitError,
  DoorCatalog,
  DoorCatalogRow,
  DoorOpeningSpec,
  DoorOptionSpec,
  DoorPartSpec,
  DoorProjectResponse,
  fetchDoorCatalog,
  fetchCustomerEstimate,
  fetchSalesPresets,
  priceCustomerEstimate,
  quoteDoors,
  SalesPreset,
  isLockedStatus,
  updateCustomerEstimate,
  uploadEstimatePhoto,
} from "@/lib/api";
import { HOUSE_PHOTO_CAPTION } from "@/components/HousePhotoView";
import { estimateToDraft, newEstimateLineId } from "@/lib/quoteHandoff";
import { describeDoorLine } from "@/lib/productDescriptions";
import { overrideReasonFor, useViewMode } from "@/lib/viewMode";
import DealPanel from "@/components/estimate/DealPanel";
import FavouritesBar from "@/components/estimate/FavouritesBar";
import QuoteProjectBar from "@/components/estimate/QuoteProjectBar";
import ProjectAccessGate from "@/components/ProjectAccessGate";
import LocationInput from "@/components/LocationInput";
import DoorConfigurator from "@/components/DoorConfigurator";
import { emptySelection, normalizeSelection, PipelineSelection, selectionSummary, specFromSelection } from "@/lib/doorPipeline";

const GLASS_SERIES: Record<string, string> = {
  A: "group_a",
  B: "group_b",
  C: "group_c",
  D: "group_d",
  W: "wrought_iron",
};

// Lock and handle choices live in their own section; everything else stays in
// the generic catalog-options picker.
const HARDWARE_CATEGORIES = new Set([
  "ferco_multi_point_locks_handles",
  "other_multi_point_handles",
  "ferco_smart_lock",
]);

type IncludedDefault = "sill" | "hinges" | "brickmould";

const INCLUDED_DEFAULTS: Array<{ key: IncludedDefault; label: (catalog: DoorCatalog) => string }> = [
  { key: "sill", label: (catalog) => `${catalog.quote_defaults?.sill || "Black Anodized"} sill` },
  { key: "hinges", label: () => "HD hinges (per slab)" },
  { key: "brickmould", label: (catalog) => `Brickmould ×${catalog.quote_defaults?.brickmould_qty ?? 3} (finish follows door)` },
];

type OpeningDraft = DoorOpeningSpec & { label: string; finish: string };

/** A saved door favourite: the whole opening configuration except its label. */
type DoorFavourite = Omit<OpeningDraft, "label">;

function favouriteFromOpening(draft: DoorOpeningSpec): DoorFavourite {
  const { label: _label, ...options } = draft;
  return JSON.parse(JSON.stringify(options)) as DoorFavourite;
}

/** Rebuild an opening from a saved favourite, or null when it no longer fits the catalog. */
function openingFromFavourite(payload: unknown, catalog: DoorCatalog, label: string): OpeningDraft | null {
  if (!payload || typeof payload !== "object") return null;
  const saved = JSON.parse(JSON.stringify(payload)) as Partial<DoorFavourite>;
  const material = catalog.materials.find((entry) => entry.key === saved.material);
  const layout = catalog.opening_types.find((type) => type.key === saved.opening_type);
  if (saved.pipeline && catalog.pipeline) {
    return { ...(saved as DoorFavourite), label, finish: String(saved.finish || ""), pipeline: normalizeSelection(catalog.pipeline, saved.pipeline).selection };
  }
  if (!material || !layout || !saved.door || typeof saved.door !== "object") return null;
  const finish = material.finishes.some((item) => item.key === saved.finish) ? String(saved.finish) : material.finishes[0]?.key || "";
  return {
    ...(saved as DoorFavourite),
    label,
    finish,
    door: saved.door,
    door2: layout.doors === 2 ? saved.door2 || firstPart(catalog, material.key, "door") : undefined,
    sidelites: Array.from({ length: layout.sidelites }, (_, index) => saved.sidelites?.[index] || firstPart(catalog, material.key, "sidelite")),
    pull_bars: Array.isArray(saved.pull_bars) ? saved.pull_bars : [],
    options: Array.isArray(saved.options) ? saved.options : [],
  };
}

type DoorQuoteOpening = {
  id: string;
  location: string;
  description: string;
  spec: DoorOpeningSpec;
};

function money(value: number) {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency: "CAD",
    maximumFractionDigits: 2,
  }).format(value);
}

function keyForRow(row: DoorCatalogRow, index: number) {
  return [
    row.series,
    row.component,
    row.height,
    row.glass_size || "",
    row.panel || "",
    index,
  ].join("|");
}

function materialData(catalog: DoorCatalog, material: OpeningDraft["material"]) {
  return catalog.materials.find((entry) => entry.key === material) || catalog.materials[0];
}

function partFromRow(row: DoorCatalogRow, existing: DoorPartSpec, design?: string) {
  return {
    series: row.series,
    glass_size: row.glass_size || undefined,
    panel: row.panel || undefined,
    height: row.height,
    qty: existing.qty || 1,
    direct_glazed: existing.direct_glazed || false,
    design: design ?? existing.design,
  } satisfies DoorPartSpec;
}

function firstPart(
  catalog: DoorCatalog,
  material: OpeningDraft["material"],
  component: "door" | "sidelite"
): DoorPartSpec {
  const data = materialData(catalog, material);
  const rows = data.slabs.filter(
    (row) => row.kind === "slab" && row.component === component
  );
  const preferred = rows.find((row) => row.series === "group_a") || rows[0];
  if (!preferred) {
    return { series: "solid_panel", height: '6\'8"', qty: 1 };
  }
  return partFromRow(preferred, { height: preferred.height, qty: 1 });
}

function makeOpening(
  catalog: DoorCatalog,
  material: OpeningDraft["material"],
  openingType: DoorOpeningSpec["opening_type"],
  label = "Opening 1"
): OpeningDraft {
  const layout = catalog.opening_types.find((type) => type.key === openingType)!;
  const data = materialData(catalog, material);
  return {
    label,
    material,
    finish: data.finishes[0]?.key || "",
    opening_type: openingType,
    door: firstPart(catalog, material, "door"),
    door2: layout.doors === 2 ? firstPart(catalog, material, "door") : undefined,
    sidelites: Array.from({ length: layout.sidelites }, () => firstPart(catalog, material, "sidelite")),
    pull_bars: [],
    options: [],
  };
}

function sameSpec(a: unknown, b: unknown) {
  return JSON.stringify(a) === JSON.stringify(b);
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase tracking-wide text-slate-500">
        {label}
      </span>
      {children}
    </label>
  );
}

function PartPicker({
  catalog,
  material,
  component,
  label,
  value,
  onChange,
}: {
  catalog: DoorCatalog;
  material: OpeningDraft["material"];
  component: "door" | "sidelite";
  label: string;
  value: DoorPartSpec;
  onChange: (part: DoorPartSpec) => void;
}) {
  const data = materialData(catalog, material);
  const componentName = component === "door" ? "door" : value.direct_glazed ? "direct_glazed_sidelite" : "sidelite";
  const seriesOptions = Array.from(
    new Map(
      data.slabs
        .filter((row) => row.kind === "slab" && row.component === componentName)
        .map((row) => [row.series, row.series_label])
    ).entries()
  );
  // The pricing group (series) sets the price. A legacy spec may still name a
  // glass; resolve it to its group so the picker stays consistent.
  const selectedSeries =
    value.series ||
    GLASS_SERIES[catalog.glass_groups.find((glass) => glass.name === value.glass)?.group || ""] ||
    seriesOptions[0]?.[0];
  const groupLetter = Object.entries(GLASS_SERIES).find(([, series]) => series === selectedSeries)?.[0];
  // The design names the pattern for the order; it never moves the price.
  const designOptions = groupLetter
    ? catalog.glass_groups.filter(
        (glass) => glass.group === groupLetter && glass.materials.includes(material)
      )
    : [];
  const filteredRows = data.slabs.filter(
    (row) => row.kind === "slab" && row.component === componentName && row.series === selectedSeries
  );
  const heights = Array.from(new Set(filteredRows.map((row) => row.height)));
  const currentHeight = heights.includes(value.height) ? value.height : heights[0];
  const heightRows = filteredRows.filter((row) => row.height === currentHeight);
  const currentIndex = heightRows.findIndex(
    (row) => row.glass_size === value.glass_size && row.panel === value.panel
  );

  function chooseRow(row: DoorCatalogRow | undefined) {
    if (row) onChange(partFromRow(row, value));
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
      <div className="mb-3 flex items-center justify-between gap-3">
        <h4 className="text-sm font-semibold text-slate-900">{label}</h4>
        <Field label="Qty">
          <input
            className="input w-20"
            type="number"
            min={1}
            value={value.qty}
            onChange={(event) => onChange({ ...value, qty: Math.max(1, Number(event.target.value)) })}
          />
        </Field>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Glass pricing group">
          <select
            className="input"
            value={selectedSeries || ""}
            onChange={(event) => {
              const nextRows = data.slabs.filter(
                (row) => row.kind === "slab" && row.component === componentName && row.series === event.target.value
              );
              if (nextRows[0]) onChange({ ...partFromRow(nextRows[0], value), design: undefined });
            }}
          >
            {seriesOptions.map(([key, labelText]) => (
              <option key={key} value={key}>
                {labelText}
              </option>
            ))}
          </select>
        </Field>
        {designOptions.length > 0 && (
          <Field label="Glass design (does not change the price)">
            <select
              className="input"
              value={value.design || ""}
              onChange={(event) => onChange({ ...value, design: event.target.value || undefined })}
            >
              <option value="">TBD — customer to select</option>
              {designOptions.map((glass) => (
                <option key={glass.name} value={glass.name}>
                  {glass.name}
                </option>
              ))}
            </select>
          </Field>
        )}
        <Field label="Height">
          <select
            className="input"
            value={currentHeight || ""}
            onChange={(event) => chooseRow(filteredRows.find((row) => row.height === event.target.value))}
          >
            {heights.map((height) => (
              <option key={height}>{height}</option>
            ))}
          </select>
        </Field>
        <Field label="Size / panel row">
          <select
            className="input"
            value={currentIndex >= 0 ? String(currentIndex) : ""}
            onChange={(event) => chooseRow(heightRows[Number(event.target.value)])}
          >
            {heightRows.map((row, index) => (
              <option key={keyForRow(row, index)} value={index}>
                {row.row_label || [row.glass_size, row.panel].filter(Boolean).join(" · ")}
              </option>
            ))}
          </select>
        </Field>
        {component === "sidelite" && (
          <label className="flex items-center gap-2 text-sm text-slate-700 sm:col-span-2">
            <input
              type="checkbox"
              checked={Boolean(value.direct_glazed)}
              onChange={(event) => {
                const nextComponent = event.target.checked ? "direct_glazed_sidelite" : "sidelite";
                const nextRows = data.slabs.filter(
                  (row) => row.kind === "slab" && row.component === nextComponent
                );
                const nextRow = nextRows.find((row) => row.series === selectedSeries) || nextRows[0];
                if (nextRow) {
                  onChange({ ...partFromRow(nextRow, value), direct_glazed: event.target.checked });
                }
              }}
            />
            Direct-glazed sidelite
          </label>
        )}
      </div>
    </div>
  );
}

function OptionEditor({
  options,
  value,
  onChange,
  onRemove,
}: {
  options: DoorCatalog["materials"][number]["options"];
  value: DoorOptionSpec;
  onChange: (value: DoorOptionSpec) => void;
  onRemove: () => void;
}) {
  const categories = Array.from(new Map(options.map((option) => [option.category, option.category_label])).entries());
  const category = value.category || categories[0]?.[0] || "";
  const categoryOptions = options.filter((option) => option.category === category);
  const selected = categoryOptions.find((option) => option.item === value.item) || categoryOptions[0];
  return (
    <div className="grid gap-2 rounded-lg border border-slate-200 bg-white p-3 sm:grid-cols-[1fr_1.5fr_auto]">
      <select
        className="input"
        value={category}
        onChange={(event) => {
          const next = options.find((option) => option.category === event.target.value);
          onChange({ ...value, category: event.target.value, item: next?.item || "", column: next?.columns?.[0] });
        }}
      >
        {categories.map(([key, label]) => (
          <option key={key} value={key}>{label}</option>
        ))}
      </select>
      <select
        className="input"
        value={selected?.item || value.item}
        onChange={(event) => {
          const next = categoryOptions.find((option) => option.item === event.target.value);
          onChange({ ...value, category, item: event.target.value, column: next?.columns?.[0] });
        }}
      >
        {categoryOptions.map((option) => <option key={option.item}>{option.item}</option>)}
      </select>
      <button type="button" className="text-xs font-medium text-rose-600 hover:underline" onClick={onRemove}>
        Remove
      </button>
      {selected?.columns && selected.columns.length > 0 && (
        <select
          className="input sm:col-span-2"
          value={value.column || selected.columns[0]}
          onChange={(event) => onChange({ ...value, column: event.target.value })}
        >
          {selected.columns.map((column) => <option key={column}>{column}</option>)}
        </select>
      )}
    </div>
  );
}

export default function DoorQuoteBuilder({ projectId, editDoors = false, editDoorId }: { projectId?: string; editDoors?: boolean; editDoorId?: string }) {
  const [catalog, setCatalog] = useState<DoorCatalog | null>(null);
  const [project, setProject] = useState<CustomerEstimate | null>(null);
  const [draft, setDraft] = useState<OpeningDraft | null>(null);
  const [openings, setOpenings] = useState<DoorQuoteOpening[]>([]);
  // Door-on-the-house pictures the rep chose to keep, by door line ("draft": the door being built, not added yet).
  // They go up with the doors when they are saved to the estimate: a new door has no estimate line before that.
  const [housePhotos, setHousePhotos] = useState<Record<string, File>>({});
  const [result, setResult] = useState<DoorProjectResponse | null>(null);
  const { mode: presentationMode, managerTokenRequired } = useViewMode();
  const [overrideReason, setOverrideReason] = useState("");
  const [managerToken, setManagerToken] = useState("");
  const [loading, setLoading] = useState(true);
  const [handoffBusy, setHandoffBusy] = useState(false);
  const [handoffEstimateId, setHandoffEstimateId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [autoPriceError, setAutoPriceError] = useState<string | null>(null);
  const [projectLoading, setProjectLoading] = useState(Boolean(projectId));
  const [editHydrated, setEditHydrated] = useState(false);
  const [selectedEditDoorId, setSelectedEditDoorId] = useState<string | null>(null);
  const [salesPresets, setSalesPresets] = useState<SalesPreset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState("standard");
  const [negotiatedDiscount, setNegotiatedDiscount] = useState(0);
  // The limit a refused quote reported, for the doors and preset it was refused for.
  const [refusedLimit, setRefusedLimit] = useState<{ key: string; percent: number } | null>(null);
  const [favourites, setFavourites] = useState<SavedTemplate<DoorFavourite>[]>([]);
  const [selectedFavouriteId, setSelectedFavouriteId] = useState("");
  const [favouritesBusy, setFavouritesBusy] = useState(false);
  const [favouritesError, setFavouritesError] = useState<string | null>(null);
  const [favouritesNotice, setFavouritesNotice] = useState<string | null>(null);
  // The step-by-step configurator is the default editor. Openings saved from
  // the classic price-book form (no `pipeline`) open in that form instead.
  const [editorMode, setEditorMode] = useState<"pipeline" | "classic">("pipeline");
  const [pipe, setPipe] = useState<PipelineSelection>(emptySelection);
  const [openingLabel, setOpeningLabel] = useState("Opening 1");
  const [draftLocation, setDraftLocation] = useState("");
  const autoPriceRequestRef = useRef(0);

  useEffect(() => {
    fetchTemplates<DoorFavourite>("door")
      .then(setFavourites)
      .catch((reason) => setFavouritesError(reason instanceof Error ? `Could not load favourites: ${reason.message}` : "Could not load favourites."));
  }, []);

  useEffect(() => {
    Promise.all([fetchDoorCatalog(), fetchSalesPresets()])
      .then(([nextCatalog, sales]) => {
        setCatalog(nextCatalog);
        setSalesPresets(sales.presets);
        setDraft(makeOpening(nextCatalog, "fiberglass", "single_door"));
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load door catalog."))
      .finally(() => setLoading(false));
  }, []);

  useEffect(() => {
    if (!projectId) {
      setProject(null);
      setProjectLoading(false);
      return;
    }
    setProjectLoading(true);
    fetchCustomerEstimate(projectId)
      .then((loaded) => {
        setProject(loaded);
        setSelectedPresetId(loaded.commercial.preset_id || "standard");
        setNegotiatedDiscount(loaded.commercial.negotiated_discount_percent || 0);
      })
      .catch((reason) => setError(reason instanceof Error ? reason.message : "Could not load the selected project."))
      .finally(() => setProjectLoading(false));
  }, [projectId]);

  useEffect(() => {
    if (!editDoors || !project || !catalog || editHydrated) return;
    if (!project.doors.length) {
      setError("This project does not have any saved door openings to edit.");
      setEditHydrated(true);
      return;
    }
    const loaded = project.doors.map((opening) => ({
      id: opening.id,
      location: opening.location,
      description: opening.description,
      spec: { ...opening.spec, label: opening.spec.label || opening.description || "Door opening", finish: opening.spec.finish || "" } as OpeningDraft,
    }));
    setOpenings(loaded);
    // Opened from a door drawing on the estimate: start on that opening.
    const first = loaded.find((opening) => opening.id === editDoorId) || loaded[0];
    setSelectedEditDoorId(first.id);
    loadIntoEditor(first.spec, catalog);
    setDraftLocation(first.location);
    setEditHydrated(true);
  }, [catalog, editDoors, editHydrated, project]);

  const data = useMemo(
    () => (catalog && draft ? materialData(catalog, draft.material) : null),
    [catalog, draft]
  );
  const pipelineCatalog = catalog?.pipeline || null;
  const pipelineSpec = useMemo(
    () => (pipelineCatalog ? specFromSelection(pipelineCatalog, pipe, openingLabel) : null),
    [pipelineCatalog, pipe, openingLabel],
  );
  /** The opening being edited, or null while the configurator is incomplete. */
  const activeSpec: DoorOpeningSpec | null = editorMode === "classic" ? draft : (pipelineSpec as DoorOpeningSpec | null);

  function loadIntoEditor(spec: DoorOpeningSpec, currentCatalog: DoorCatalog | null = catalog) {
    if (spec.pipeline && currentCatalog?.pipeline) {
      setEditorMode("pipeline");
      setPipe(normalizeSelection(currentCatalog.pipeline, spec.pipeline).selection);
      setOpeningLabel(spec.label || "Door opening");
    } else {
      setEditorMode("classic");
      setDraft({ ...spec, label: spec.label || "Door opening", finish: spec.finish || "" } as OpeningDraft);
    }
  }
  const selectedPreset = useMemo(
    () => salesPresets.find((preset) => preset.id === selectedPresetId) || salesPresets[0],
    [salesPresets, selectedPresetId],
  );
  // A discount over the limit needs a manager approval reason (automatic while
  // the manager token is off), the same as window quotes. The floor depends on
  // the project cost, so until a price lands the limit comes from the refusal
  // (a smaller door can leave far less room than the preset cap).
  const pricingKey = JSON.stringify([selectedPreset?.id || selectedPresetId, buildPayload()]);
  const allowedMax = result?.sales_pricing.maximum_allowed_discount_percent
    ?? (refusedLimit?.key === pricingKey ? refusedLimit.percent : null)
    ?? selectedPreset?.max_discount_percent ?? 0;
  const needsOverride = Math.max(-MAX_PRICE_INCREASE_PERCENT, negotiatedDiscount) > allowedMax + 1e-9;
  const approvalReason = needsOverride ? overrideReasonFor(overrideReason, managerTokenRequired) : "";
  const approvalMissing = needsOverride && (!approvalReason || (managerTokenRequired && !managerToken.trim()));
  const approvalToken = needsOverride ? managerToken.trim() || undefined : undefined;
  const commercial: CommercialSettings = {
    preset_id: selectedPreset?.id || selectedPresetId,
    negotiated_discount_percent: negotiatedDiscount,
    // Always set, so an approval saved with an earlier discount is not carried into the project.
    manager_override_reason: approvalReason || undefined,
    presentation_mode: "internal",
  };
  function rememberRefusedLimit(reason: unknown, key: string) {
    if (reason instanceof DiscountLimitError && reason.maximumAllowedDiscountPercent != null) {
      setRefusedLimit({ key, percent: reason.maximumAllowedDiscountPercent });
    }
  }
  const approvalMessage = `This discount (${negotiatedDiscount.toFixed(1)}%) is over your limit (${allowedMax.toFixed(1)}%). Enter a manager approval reason${managerTokenRequired ? " and authorization token" : ""}, or reduce the discount.`;
  // The sliding margin and profit floor are set on the whole project: price
  // these openings with the project's windows (and its other doors when adding).
  const costContext = projectId ? { project_id: projectId, scope: editDoors ? "replace_doors" as const : "append" as const } : undefined;

  function updateDraft(next: OpeningDraft) {
    setDraft(next);
    setResult(null);
  }

  // Live pricing: re-quote as the rep edits, so the number on screen always
  // matches the configuration. A failed refresh keeps the last good result
  // visible but flags that it no longer matches the current selections.
  useEffect(() => {
    const requestId = ++autoPriceRequestRef.current;
    if (!catalog) return;
    const payload = buildPayload();
    if (!payload.length) return;
    if (approvalMissing) {
      setAutoPriceError(approvalMessage);
      return;
    }
    const key = pricingKey;
    const timer = setTimeout(() => {
      quoteDoors(payload, commercial, costContext, approvalToken)
        .then((response) => {
          if (autoPriceRequestRef.current !== requestId) return;
          setResult(response);
          setAutoPriceError(null);
          setError(null);
        })
        .catch((reason) => {
          if (autoPriceRequestRef.current !== requestId) return;
          rememberRefusedLimit(reason, key);
          setAutoPriceError(reason instanceof Error ? reason.message : "The live price could not be updated.");
        });
    }, 600);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft, pipe, openingLabel, editorMode, openings, catalog, selectedPresetId, negotiatedDiscount, allowedMax, approvalReason, approvalToken]);

  async function saveFavourite() {
    if (!activeSpec) return;
    const name = window.prompt("Name this door favourite (e.g. Fiberglass single, group A glass):")?.trim();
    if (!name) return;
    setFavouritesBusy(true);
    setFavouritesError(null);
    setFavouritesNotice(null);
    try {
      const saved = await createTemplate(name, "door", favouriteFromOpening(activeSpec));
      setFavourites((current) => [...current.filter((item) => item.id !== saved.id), saved]);
      setSelectedFavouriteId(saved.id);
      setFavouritesNotice(`Saved “${saved.name}”.`);
    } catch (reason) {
      setFavouritesError(reason instanceof Error ? `Could not save the favourite: ${reason.message}` : "Could not save the favourite.");
    } finally {
      setFavouritesBusy(false);
    }
  }

  function applySavedFavourite(id = selectedFavouriteId) {
    const favourite = favourites.find((item) => item.id === id);
    if (!favourite || !catalog) return;
    const label = editorMode === "classic" && draft ? draft.label : openingLabel;
    const next = openingFromFavourite(favourite.payload, catalog, label);
    if (!next) {
      setFavouritesNotice(null);
      setFavouritesError(`“${favourite.name}” no longer matches the door catalog and could not be applied.`);
      return;
    }
    loadIntoEditor(next);
    setResult(null);
    setFavouritesError(null);
    setFavouritesNotice(`Applied “${favourite.name}” — the opening label is unchanged.`);
  }

  async function removeFavourite() {
    const favourite = favourites.find((item) => item.id === selectedFavouriteId);
    if (!favourite || !window.confirm(`Delete the favourite “${favourite.name}”?`)) return;
    setFavouritesBusy(true);
    setFavouritesError(null);
    setFavouritesNotice(null);
    try {
      await deleteTemplate(favourite.id);
      setFavourites((current) => current.filter((item) => item.id !== favourite.id));
      setSelectedFavouriteId("");
    } catch (reason) {
      setFavouritesError(reason instanceof Error ? `Could not delete the favourite: ${reason.message}` : "Could not delete the favourite.");
    } finally {
      setFavouritesBusy(false);
    }
  }

  function updateOpeningType(nextType: DoorOpeningSpec["opening_type"]) {
    if (!catalog || !draft) return;
    const layout = catalog.opening_types.find((type) => type.key === nextType)!;
    updateDraft({
      ...draft,
      opening_type: nextType,
      door2: layout.doors === 2 ? draft.door2 || firstPart(catalog, draft.material, "door") : undefined,
      sidelites: Array.from({ length: layout.sidelites }, (_, index) => draft.sidelites[index] || firstPart(catalog, draft.material, "sidelite")),
    });
  }

  function updateMaterial(nextMaterial: OpeningDraft["material"]) {
    if (!catalog || !draft) return;
    updateDraft(makeOpening(catalog, nextMaterial, draft.opening_type, draft.label));
  }

  function buildPayload(): DoorOpeningSpec[] {
    const spec = activeSpec;
    if (editDoors) {
      return openings.map((opening) => opening.id === selectedEditDoorId ? spec || opening.spec : opening.spec);
    }
    const saved = openings.map((opening) => opening.spec);
    if (!spec) return saved;
    if (!openings.length) return [spec];
    return sameSpec(saved[saved.length - 1], spec) ? saved : [...saved, spec];
  }

  /** Index of the opening being edited within the priced payload, or -1. */
  function activeIndex(payloadLength: number) {
    if (!activeSpec) return -1;
    if (editDoors) return openings.findIndex((opening) => opening.id === selectedEditDoorId);
    return payloadLength - 1;
  }

  function addOpening() {
    const spec = activeSpec;
    if (!spec) return;
    const description = describeDoorLine(spec, catalog);
    const last = openings[openings.length - 1];
    if (last && sameSpec(last.spec, spec)) return;
    const id = newEstimateLineId("door");
    setOpenings((current) => [...current, { id, location: draftLocation, description, spec }]);
    // A picture kept while building this door goes with it.
    setHousePhotos(({ draft, ...rest }) => (draft ? { ...rest, [id]: draft } : rest));
    setResult(null);
  }

  /** Upload the kept door-on-the-house pictures for doors now on the estimate; a failure doesn't stop the save. */
  async function uploadHousePhotos(estimateId: string, doorIds: string[]): Promise<string | null> {
    const failed: string[] = [];
    for (const [lineId, file] of Object.entries(housePhotos)) {
      if (!doorIds.includes(lineId)) continue;
      try {
        await uploadEstimatePhoto(estimateId, file, lineId, HOUSE_PHOTO_CAPTION);
      } catch {
        failed.push(lineId);
      }
    }
    return failed.length ? `${failed.length === 1 ? "A door-on-the-house picture" : `${failed.length} door-on-the-house pictures`} could not be saved.` : null;
  }

  function removeOpening(index: number) {
    const target = openings[index];
    if (!target) return;
    // A saved opening leaves the estimate when the changes are saved; ask first.
    if (editDoors && !window.confirm(`Remove ${target.location || target.spec.label || `opening ${index + 1}`} from this estimate? It is taken off when you save the changes.`)) return;
    const remaining = openings.filter((_, itemIndex) => itemIndex !== index);
    setOpenings(remaining);
    if (editDoors && target.id === selectedEditDoorId) {
      const next = remaining[Math.min(index, remaining.length - 1)];
      setSelectedEditDoorId(next?.id || null);
      if (next) {
        loadIntoEditor(next.spec);
        setDraftLocation(next.location);
      }
    }
    setResult(null);
  }

  function selectEditOpening(opening: DoorQuoteOpening) {
    if (!editDoors || opening.id === selectedEditDoorId) return;
    const spec = activeSpec;
    setOpenings((current) => current.map((item) => item.id === selectedEditDoorId ? { ...item, spec: spec || item.spec, location: draftLocation } : item));
    setSelectedEditDoorId(opening.id);
    loadIntoEditor(opening.spec);
    setDraftLocation(opening.location);
    setResult(null);
  }

  async function generateQuote() {
    const payload = buildPayload();
    if (!payload.length) return;
    if (approvalMissing) {
      setError(approvalMessage);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const response = await quoteDoors(payload, commercial, costContext, approvalToken);
      setOpenings((current) => payload.map((spec, index) => ({
        id: current[index]?.id || newEstimateLineId("door"),
        location: current[index]?.location || "",
        description: current[index]?.description || describeDoorLine(spec, catalog),
        spec,
      })));
      setResult(response);
    } catch (reason) {
      rememberRefusedLimit(reason, pricingKey);
      setError(reason instanceof Error ? reason.message : "Could not price this door opening.");
    } finally {
      setLoading(false);
    }
  }

  async function sendToProjectEstimate() {
    if (!projectId || !project || isLockedStatus(project.status)) return;
    // Editing may remove every opening; that needs no price. Anything else does.
    const removingAll = editDoors && !openings.length;
    if (!removingAll && (!result || !openings.length)) return;
    setHandoffBusy(true);
    setHandoffEstimateId(null);
    setError(null);
    const doors: CustomerDoorOpening[] = openings.map((opening) => {
      const edited = opening.id === selectedEditDoorId && activeSpec ? activeSpec : null;
      // A description the builder generated follows the edited door; one the rep wrote is kept.
      const generated = opening.description.trim() === describeDoorLine(opening.spec, catalog).trim();
      return {
        id: opening.id,
        location: opening.id === selectedEditDoorId && editDoors ? draftLocation : opening.location,
        description: edited && generated ? describeDoorLine(edited, catalog) : opening.description,
        spec: edited || opening.spec,
      };
    });
    const projectHasProducts = project.windows.length > 0 || project.doors.length > 0;
    try {
      if (editDoors) {
        const draftPayload: CustomerEstimateDraft = estimateToDraft(project, {
          doors,
          commercial: { ...project.commercial, ...commercial },
        });
        const saved = await updateCustomerEstimate(project.id, draftPayload);
        const photoProblem = await uploadHousePhotos(saved.id, doors.map((door) => door.id));
        if (photoProblem) window.alert(photoProblem);
        if (!doors.length && !saved.windows.length) {
          // Nothing left to price; the project page offers to add products again.
          window.location.href = `/projects/${saved.id}`;
          return;
        }
        const priced = await priceCustomerEstimate(saved.id, approvalToken);
        window.location.href = `/projects/${priced.id}`;
        return;
      }
      const assigned = await appendCustomerEstimateLines(projectId, {
        windows: [],
        doors,
        commercial: projectHasProducts ? { ...project.commercial, ...commercial } : commercial,
      });
      const photoProblem = await uploadHousePhotos(assigned.id, doors.map((door) => door.id));
      if (photoProblem) window.alert(photoProblem);
      try {
        const priced = await priceCustomerEstimate(assigned.id, approvalToken);
        window.location.href = `/projects/${priced.id}`;
      } catch (pricingError) {
        setHandoffEstimateId(assigned.id);
        setError(pricingError instanceof Error ? `Door quote assigned, but project pricing needs attention: ${pricingError.message}` : "Door quote assigned, but project pricing needs attention.");
      }
    } catch (handoffError) {
      setError(handoffError instanceof Error ? handoffError.message : "Could not assign the door quote to this project.");
    } finally {
      setHandoffBusy(false);
    }
  }

  if (!projectId) return <ProjectAccessGate product="door" />;
  if (projectLoading) return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading project…</p>;
  if (!project) return <p className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{error || "The selected project could not be loaded."}</p>;
  if (loading && !catalog) {
    return <p className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-500">Loading Palma door catalog…</p>;
  }
  if (!catalog || (editorMode === "classic" && (!draft || !data))) {
    return <p className="rounded-xl border border-rose-200 bg-rose-50 p-6 text-sm text-rose-700">{error || "Door catalog unavailable."}</p>;
  }
  if (editDoors && editHydrated && !openings.length && project.doors.length) {
    const count = project.doors.length;
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-6 text-sm text-slate-700">
        <p className="font-semibold text-slate-900">{count === 1 ? "The door opening was removed." : `All ${count} door openings removed.`}</p>
        <p className="mt-1 text-slate-500">Save to take {count === 1 ? "it" : "them"} off {project.estimate_number || "this estimate"}. {project.windows.length ? "The windows stay and the project is repriced." : "The estimate will have no products until you add some."}</p>
        {error ? <p className="mt-3 text-rose-700">{error}</p> : null}
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <button type="button" className="rounded-lg bg-brand-600 px-4 py-2 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60" onClick={sendToProjectEstimate} disabled={handoffBusy || isLockedStatus(project.status)}>{handoffBusy ? "Saving changes…" : "Save changes"}</button>
          <Link href={`/projects/${project.id}`} className="text-sm font-semibold text-slate-600 hover:underline">Cancel — keep the doors</Link>
        </div>
      </div>
    );
  }

  /** The full price-book form, kept for classic openings and options the pipeline does not cover. */
  function classicEditor(draft: OpeningDraft, data: ReturnType<typeof materialData>) {
    if (!catalog) return null;
    const openingMeta = catalog.opening_types.find((type) => type.key === draft.opening_type)!;
    const transomMeta = data.transoms.find((transom) => transom.shape === (draft.transom?.shape || "rectangle"));
    const hardwareOptions = data.options.filter((option) => HARDWARE_CATEGORIES.has(option.category));
    const generalOptions = data.options.filter((option) => !HARDWARE_CATEGORIES.has(option.category));
    const selectedPanel = data.panel_upcharges[0];
    const selectedPull = data.pull_bars[0];
    return (
      <>
          <div className="mt-6 grid gap-4 sm:grid-cols-2">
            <Field label="Material">
              <select className="input" value={draft.material} onChange={(event) => updateMaterial(event.target.value as OpeningDraft["material"]) }>
                {catalog.materials.map((entry) => <option key={entry.key} value={entry.key}>{entry.label}</option>)}
              </select>
            </Field>
            <Field label="Finish">
              <select className="input" value={draft.finish} onChange={(event) => updateDraft({ ...draft, finish: event.target.value })}>
                {data.finishes.map((finish) => <option key={finish.key} value={finish.key}>{finish.label}</option>)}
              </select>
            </Field>
            <Field label="Opening type">
              <select className="input" value={draft.opening_type} onChange={(event) => updateOpeningType(event.target.value as DoorOpeningSpec["opening_type"]) }>
                {catalog.opening_types.map((type) => <option key={type.key} value={type.key}>{type.label}</option>)}
              </select>
            </Field>
          </div>

          {catalog.quote_defaults && Object.keys(catalog.quote_defaults).length > 0 && (
            <div className="mt-4 rounded-xl border border-emerald-100 bg-emerald-50/60 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-emerald-800">Included standard</p>
              <p className="mt-1 text-xs text-emerald-700">These ride on every quote automatically. Untick to leave one off; adding your own sill/hinge/brickmould line below also overrides it.</p>
              <div className="mt-2 flex flex-wrap gap-4">
                {INCLUDED_DEFAULTS.map(({ key, label }) => {
                  const skipped = (draft.skip_defaults || []).includes(key);
                  return (
                    <label key={key} className="flex items-center gap-2 text-sm text-emerald-900">
                      <input
                        type="checkbox"
                        checked={!skipped}
                        onChange={(event) => {
                          const next = new Set(draft.skip_defaults || []);
                          if (event.target.checked) next.delete(key);
                          else next.add(key);
                          updateDraft({ ...draft, skip_defaults: Array.from(next) });
                        }}
                      />
                      {label(catalog)}
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="mt-6 space-y-3">
            <PartPicker catalog={catalog} material={draft.material} component="door" label="Door slab" value={draft.door || firstPart(catalog, draft.material, "door")} onChange={(door) => updateDraft({ ...draft, door })} />
            {openingMeta.doors === 2 && draft.door2 && (
              <PartPicker catalog={catalog} material={draft.material} component="door" label="Second door slab" value={draft.door2} onChange={(door2) => updateDraft({ ...draft, door2 })} />
            )}
            {draft.sidelites.map((sidelite, index) => (
              <PartPicker key={index} catalog={catalog} material={draft.material} component="sidelite" label={`Sidelite ${index + 1}`} value={sidelite} onChange={(next) => updateDraft({ ...draft, sidelites: draft.sidelites.map((item, itemIndex) => itemIndex === index ? next : item) })} />
            ))}
          </div>

          <div className="mt-6 border-t border-slate-100 pt-6">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Transom</h3>
                <p className="text-xs text-slate-500">Optional frame, glass area, minimum billing, and tempering.</p>
              </div>
              <input type="checkbox" checked={Boolean(draft.transom)} onChange={(event) => updateDraft({ ...draft, transom: event.target.checked ? { shape: "rectangle", sq_ft: 10, tempered: false, qty: 1 } : undefined })} />
            </div>
            {draft.transom && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Shape">
                  <select className="input" value={draft.transom.shape} onChange={(event) => updateDraft({ ...draft, transom: { ...draft.transom!, shape: event.target.value as "rectangle" | "shapes" } })}>
                    {data.transoms.map((transom) => <option key={transom.shape} value={transom.shape}>{transom.shape_label}</option>)}
                  </select>
                </Field>
                <Field label="Glass pricing group">
                  <select className="input" value={draft.transom.glass || ""} onChange={(event) => updateDraft({ ...draft, transom: { ...draft.transom!, glass: event.target.value || undefined } })}>
                    <option value="">Frame only</option>
                    {(transomMeta?.glass || []).map((glass) => <option key={glass} value={glass}>{glass.replace(/_/g, " ")}</option>)}
                  </select>
                </Field>
                {draft.transom.glass && <Field label="Glass sq. ft."><input className="input" type="number" min={0.01} step={0.1} value={draft.transom.sq_ft} onChange={(event) => updateDraft({ ...draft, transom: { ...draft.transom!, sq_ft: Number(event.target.value) } })} /></Field>}
                <label className="flex items-center gap-2 text-sm text-slate-700"><input type="checkbox" checked={draft.transom.tempered} onChange={(event) => updateDraft({ ...draft, transom: { ...draft.transom!, tempered: event.target.checked } })} /> Tempered transom glass</label>
              </div>
            )}
          </div>

          <div className="mt-6 border-t border-slate-100 pt-6">
            <div className="flex items-center justify-between gap-3">
              <div><h3 className="text-sm font-semibold text-slate-900">Panel upcharge</h3><p className="text-xs text-slate-500">Optional price-book panel selection with width-band pricing.</p></div>
              <input type="checkbox" checked={Boolean(draft.panel_upcharge)} onChange={(event) => updateDraft({ ...draft, panel_upcharge: event.target.checked && selectedPanel ? { code: selectedPanel.code, height: selectedPanel.height, width: 36, qty: 1 } : undefined })} />
            </div>
            {draft.panel_upcharge && (
              <div className="mt-4 grid gap-3 sm:grid-cols-2">
                <Field label="Panel"><select className="input" value={draft.panel_upcharge.code || ""} onChange={(event) => { const panel = data.panel_upcharges.find((item) => item.code === event.target.value); updateDraft({ ...draft, panel_upcharge: { ...draft.panel_upcharge!, code: event.target.value, panel: panel?.panel, height: panel?.height || draft.panel_upcharge!.height } }); }}>{data.panel_upcharges.map((panel) => <option key={`${panel.code}-${panel.height}`} value={panel.code}>{panel.panel} · {panel.height}</option>)}</select></Field>
                <Field label="Width (in)"><input className="input" type="number" min={1} step={0.1} value={draft.panel_upcharge.width} onChange={(event) => updateDraft({ ...draft, panel_upcharge: { ...draft.panel_upcharge!, width: Number(event.target.value) } })} /></Field>
              </div>
            )}
          </div>

          <div className="mt-6 border-t border-slate-100 pt-6">
            <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Pull-bar hardware</h3><p className="text-xs text-slate-500">Each selected row is the all-in Palma hardware price.</p></div><button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => selectedPull && updateDraft({ ...draft, pull_bars: [...draft.pull_bars, { style: selectedPull.style, block: selectedPull.block, length_in: selectedPull.length_in, finish: selectedPull.finish, shape: selectedPull.shape, qty: 1 }] })}>Add pull bar</button></div>
            <div className="mt-4 space-y-2">
              {draft.pull_bars.map((pull, index) => <div key={index} className="grid gap-2 rounded-lg border border-slate-200 bg-slate-50 p-3 sm:grid-cols-[1fr_auto]"><select className="input" value={`${pull.style}|${pull.block}|${pull.length_in}|${pull.finish}|${pull.shape}`} onChange={(event) => { const choice = data.pull_bars.find((item) => `${item.style}|${item.block}|${item.length_in}|${item.finish}|${item.shape}` === event.target.value); if (!choice) return; updateDraft({ ...draft, pull_bars: draft.pull_bars.map((item, itemIndex) => itemIndex === index ? { ...item, style: choice.style, block: choice.block, length_in: choice.length_in, finish: choice.finish, shape: choice.shape } : item) }); }}>{Array.from(new Map(data.pull_bars.map((item) => [`${item.style}|${item.block}|${item.length_in}|${item.finish}|${item.shape}`, item])).values()).map((item) => <option key={`${item.style}|${item.block}|${item.length_in}|${item.finish}|${item.shape}`} value={`${item.style}|${item.block}|${item.length_in}|${item.finish}|${item.shape}`}>{item.length_in}&quot; {item.finish_label} {item.shape} · {item.block_label}</option>)}</select><button type="button" className="text-xs font-medium text-rose-600 hover:underline" onClick={() => updateDraft({ ...draft, pull_bars: draft.pull_bars.filter((_, itemIndex) => itemIndex !== index) })}>Remove</button></div>)}
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-6">
            <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Locks &amp; hardware</h3><p className="text-xs text-slate-500">Multipoint locks, handle sets, and Tedee smart-lock add-ons. Tedee pairs only with FERCO handles, Miami handles, and pull bars.</p></div><button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => { const first = hardwareOptions[0]; if (first) updateDraft({ ...draft, options: [...draft.options, { category: first.category, item: first.item, column: first.columns?.[0], qty: 1 }] }); }}>Add hardware</button></div>
            <div className="mt-4 space-y-2">
              {draft.options.map((option, index) => HARDWARE_CATEGORIES.has(option.category || "") ? <OptionEditor key={index} options={hardwareOptions} value={option} onChange={(next) => updateDraft({ ...draft, options: draft.options.map((item, itemIndex) => itemIndex === index ? next : item) })} onRemove={() => updateDraft({ ...draft, options: draft.options.filter((_, itemIndex) => itemIndex !== index) })} /> : null)}
            </div>
          </div>

          <div className="mt-6 border-t border-slate-100 pt-6">
            <div className="flex items-center justify-between gap-3"><div><h3 className="text-sm font-semibold text-slate-900">Catalog options</h3><p className="text-xs text-slate-500">Optional extras are selected from Palma’s exact option rows.</p></div><button type="button" className="text-xs font-semibold text-brand-700 hover:underline" onClick={() => { const first = generalOptions[0]; if (first) updateDraft({ ...draft, options: [...draft.options, { category: first.category, item: first.item, column: first.columns?.[0], qty: 1 }] }); }}>Add option</button></div>
            <div className="mt-4 space-y-2">
              {draft.options.map((option, index) => HARDWARE_CATEGORIES.has(option.category || "") ? null : <OptionEditor key={index} options={generalOptions} value={option} onChange={(next) => updateDraft({ ...draft, options: draft.options.map((item, itemIndex) => itemIndex === index ? next : item) })} onRemove={() => updateDraft({ ...draft, options: draft.options.filter((_, itemIndex) => itemIndex !== index) })} />)}
            </div>
          </div>

      </>
    );
  }

  const customer = result?.customer_presentation;
  const priced = result ? result.openings[activeIndex(result.openings.length)] : undefined;
  const configuratorPrice = {
    pending: Boolean(activeSpec) && !result && !autoPriceError,
    error: autoPriceError,
    unitPrice: activeSpec ? priced?.sell ?? null : null,
    lineTotal: activeSpec ? priced?.sell ?? null : null,
    dealerEach: activeSpec ? priced?.material_cost ?? null : null,
  };

  const favouritesPanel = (
    <FavouritesBar
      favourites={favourites}
      selectedId={selectedFavouriteId}
      onSelect={(id) => {
        setSelectedFavouriteId(id);
        if (id) applySavedFavourite(id);
      }}
      onSave={saveFavourite}
      onDelete={removeFavourite}
      busy={favouritesBusy}
      saveDisabled={!activeSpec}
      saveTitle={activeSpec ? undefined : "Complete the door first"}
      help="A favourite stores the whole opening configuration except its label."
      notice={favouritesNotice}
      error={favouritesError}
    />
  );
  // A discount that no longer matches the last price: the panel previews it until the reprice lands.
  // The API echoes the discount rounded to 4 decimals; a $-entered one never matches exactly.
  const stale = Boolean(result) && Math.abs(Math.max(-MAX_PRICE_INCREASE_PERCENT, negotiatedDiscount) - (result?.sales_pricing.negotiated_discount_percent ?? -1)) > 5e-4;

  return (
    <div className="space-y-6">
      <QuoteProjectBar project={project} verb={editDoors ? "Editing doors in" : "Adding doors to"} />

      {editorMode === "pipeline" && pipelineCatalog ? (
        <DoorConfigurator
          key={selectedEditDoorId || "new"}
          catalog={pipelineCatalog}
          value={pipe}
          onChange={(next) => { setPipe(next); setResult(null); }}
          price={configuratorPrice}
          location={draftLocation}
          onLocationChange={setDraftLocation}
          primaryAction={editDoors ? undefined : { label: activeSpec ? "Add door to project list" : "Complete every step to add this door", onClick: addOpening, disabled: !activeSpec }}
          editingLabel={editDoors ? openingLabel : null}
          onSaveHousePhoto={(file) => setHousePhotos((current) => ({ ...current, [editDoors && selectedEditDoorId ? selectedEditDoorId : "draft"]: file }))}
        />
      ) : editorMode === "pipeline" ? (
        <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">The step-by-step door configurator needs the latest API. Use the classic editor below.</p>
      ) : null}

      <div className="grid gap-8 lg:grid-cols-5">
      {(
        <section className="space-y-6 lg:col-span-3">
        <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-base font-semibold text-slate-900">{editorMode === "classic" ? "Door opening — classic price-book editor" : "Door opening"}</h2>
              <p className="mt-1 text-sm text-slate-500">{editorMode === "classic" ? "Every Palma option row — for openings saved before the step-by-step configurator, or items it does not cover (pull bars, accents, trim)." : "Build the door in the steps above; the price updates live as you go."}</p>
              {pipelineCatalog ? (
                <button type="button" className="mt-2 text-xs font-semibold text-brand-700 hover:underline" onClick={() => { if (editorMode === "classic") { setEditorMode("pipeline"); } else { setEditorMode("classic"); if (!draft) setDraft(makeOpening(catalog, pipe.material || "fiberglass", "single_door", openingLabel)); } setResult(null); }}>
                  {editorMode === "classic" ? "← Back to the step-by-step configurator" : "Use the classic price-book editor instead"}
                </button>
              ) : null}
            </div>
            <Field label="Opening label">
              <input className="input w-44" value={editorMode === "classic" ? draft?.label || "" : openingLabel} onChange={(event) => (editorMode === "classic" && draft ? updateDraft({ ...draft, label: event.target.value }) : setOpeningLabel(event.target.value))} />
            </Field>
          </div>

          <div className="mt-4">{favouritesPanel}</div>

          {editorMode === "classic" && draft && data ? classicEditor(draft, data) : null}
          {!editDoors ? (
            <div className="mt-6">
              <button type="button" onClick={addOpening} className="rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50">Add door to project list</button>
            </div>
          ) : null}
          {error && <p className="mt-4 rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{error}</p>}
        </div>

        {openings.length > 0 && <div className="rounded-2xl border border-slate-200 bg-white p-6 shadow-sm"><h3 className="text-sm font-semibold text-slate-900">Project openings ({openings.length})</h3><ul className="mt-3 divide-y divide-slate-100">{openings.map((opening, index) => <li key={opening.id} className="py-3 text-sm"><div className="flex items-center justify-between gap-4"><div><p className="font-medium text-slate-900">{opening.spec.label || `Opening ${index + 1}`}</p><p className="text-slate-500">{opening.spec.pipeline && pipelineCatalog ? selectionSummary(pipelineCatalog, opening.spec.pipeline).join(" · ") : `${opening.spec.material} · ${opening.spec.opening_type.replace(/_/g, " ")} · ${opening.spec.finish}`}</p></div><div className="flex items-center gap-3">{editDoors ? <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => selectEditOpening(opening)}>{opening.id === selectedEditDoorId ? "Editing" : "Edit"}</button> : <button type="button" className="text-xs font-medium text-brand-700 hover:underline" onClick={() => { setOpenings([...openings, { id: newEstimateLineId("door"), location: opening.location, description: opening.description, spec: JSON.parse(JSON.stringify(opening.spec)) }]); setResult(null); }}>Duplicate</button>}<button type="button" className="text-xs font-medium text-rose-600 hover:underline" onClick={() => removeOpening(index)}>Remove</button></div></div><div className="mt-2 grid gap-2 sm:grid-cols-2"><LocationInput className="input" value={opening.location} onChange={(value) => setOpenings(openings.map((item, itemIndex) => itemIndex === index ? { ...item, location: value } : item))} placeholder="Location (e.g. Front entrance)" /><input className="input" value={opening.description} onChange={(event) => setOpenings(openings.map((item, itemIndex) => itemIndex === index ? { ...item, description: event.target.value } : item))} placeholder="Customer description (optional)" /></div></li>)}</ul></div>}
      </section>
      )}
      <aside className="lg:col-span-2">
        <div className="lg:sticky lg:top-6 lg:max-h-[calc(100vh-3rem)] lg:overflow-y-auto">
          <DealPanel
            mode={presentationMode}
            sp={result?.sales_pricing}
            totals={result ? {
              cost: result.totals.material_cost + result.totals.install,
              profit: result.totals.markup_amount,
              sell: result.totals.sell,
              hst: result.totals.hst,
              customerTotal: result.totals.customer_total,
              list: result.totals.list_total,
            } : null}
            presets={salesPresets}
            presetId={selectedPreset?.id || selectedPresetId}
            onPresetChange={(id) => {
              const next = salesPresets.find((preset) => preset.id === id);
              setSelectedPresetId(id);
              setNegotiatedDiscount(next?.default_discount_percent || 0);
              setResult(null);
            }}
            discount={negotiatedDiscount}
            maxDiscount={allowedMax}
            onDiscountChange={setNegotiatedDiscount}
            override={{ reason: overrideReason, token: managerToken, tokenRequired: managerTokenRequired, onReason: setOverrideReason, onToken: setManagerToken, applied: Boolean(result?.sales_pricing.override_applied) }}
            pricing={loading}
            stale={stale}
            priceError={autoPriceError}
            emptyText="Complete the door opening to see the price."
            customerLines={customer?.openings.map((opening) => ({
              key: opening.id,
              label: opening.label,
              detail: `${opening.location ? `${opening.location} · ` : ""}${opening.material} · ${opening.finish_label}`,
              total: opening.total,
            }))}
            details={result ? result.openings.map((opening, index) => <div key={index} className="rounded-xl bg-slate-50 p-3"><div className="flex items-start justify-between gap-2 font-semibold text-slate-800"><span>{opening.label}<span className="block text-[11px] font-normal text-slate-500">{opening.material} · {opening.finish_label}</span></span><span>{money(opening.customer_total)}</span></div><div className="mt-2 space-y-1 text-slate-600">{opening.line_items.map((item, itemIndex) => <div key={itemIndex} className="flex justify-between gap-3"><span>{item.description}{item.qty > 1 ? ` ×${item.qty}` : ""}</span><span>{money(item.list)}</span></div>)}</div><div className="mt-2 border-t border-slate-200 pt-2 text-slate-500"><p>List {money(opening.list_total)} · Material {money(opening.material_cost)} · Install {money(opening.install)}</p>{opening.lock_options?.upgrades.length ? <p className="mt-1">With double-bore prep {money(opening.lock_options.base_sell)} · {opening.lock_options.upgrades.some((upgrade) => upgrade.selected) ? "Multipoint" : "Optional multipoint"}: {opening.lock_options.upgrades.map((upgrade) => `${upgrade.tier === "small" ? "small lever" : "standard handle"} +${money(upgrade.sell)}${upgrade.selected ? " (chosen)" : ""}`).join(" · ")}</p> : null}{opening.notes.map((note) => <p key={note} className="mt-1">Note: {note}</p>)}</div></div>) : null}
            footer={<>
              {isLockedStatus(project.status) ? <p className="mb-3 rounded-lg bg-amber-50 px-3 py-2 text-xs text-amber-800">This estimate is finalized and read-only. Create a revision from the project to change it.</p> : null}
              <button type="button" className="w-full rounded-lg bg-brand-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-brand-700 disabled:opacity-60" onClick={sendToProjectEstimate} disabled={handoffBusy || (editDoors && !openings.length ? false : !openings.length || !result) || isLockedStatus(project.status)}>{handoffBusy ? (editDoors ? "Saving changes…" : "Saving doors…") : editDoors ? "Save door changes" : `Save ${openings.length} door${openings.length === 1 ? "" : "s"} to project`}</button>
              <div className="mt-2 flex items-center justify-between gap-3 text-xs text-slate-500">
                <span>{editDoors ? "Saves the doors and reprices the project." : "Window and door lines already on the project stay."}</span>
                <button type="button" className="shrink-0 font-semibold text-brand-700 hover:underline disabled:opacity-60" onClick={generateQuote} disabled={loading}>{loading ? "Updating…" : "Refresh price"}</button>
              </div>
              {handoffEstimateId ? <p className="mt-3 text-xs text-rose-700">The quote was assigned. <Link href={`/projects/${handoffEstimateId}`} className="font-semibold underline">Open project</Link> to resolve the pricing issue.</p> : null}
              {error && handoffEstimateId ? <p className="mt-2 text-xs text-rose-700">{error}</p> : null}
            </>}
          />
        </div>
      </aside>
      </div>
      <style jsx global>{`.input { width: 100%; border-radius: 0.5rem; border: 1px solid #e2e8f0; background: #fff; padding: 0.5rem 0.75rem; font-size: 0.875rem; color: #0f172a; }`}</style>
    </div>
  );
}

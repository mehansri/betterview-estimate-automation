"use client";

import { useState } from "react";
import type { QuoteCatalog } from "@/lib/api";
import type { NumericInputValue } from "@/lib/numericInput";
import WindowUnitDrawing from "@/components/WindowUnitDrawing";
import ConfiguratorShell, { ConfiguratorPrice } from "@/components/configurator/ConfiguratorShell";
import FinishStep from "@/components/configurator/FinishStep";
import { ChipGroup, InchInput, OptionCard, SectionTitle, Stepper } from "@/components/configurator/parts";
import { DOOR_COATINGS, DOOR_GLASS, DOOR_TINTS, FinishOptions } from "@/lib/productOptions";
import { OPERATION_TEXT, panelsFor, patioDrawing, SLIDING_FALLBACK, slidingPanels, slidingRowFor, swingPanels, TRANSOM_HALF_JOINT_IN } from "@/lib/patioLayout";
import { fmtInches } from "@/lib/windowLayout";

/** The patio-door fields the configurator edits; names match QuoteBuilder's draft. */
export type PatioDoorValue = FinishOptions & {
  type: "patio_sliding" | "patio_swing" | "patio_lite";
  sliding_ft: number;
  /** A non-standard sliding door: width and height are the whole frame, transom included. */
  sliding_custom: boolean;
  operation: string;
  /** A fixed transom above a sliding door, and its height. */
  transom: boolean;
  transom_height: NumericInputValue;
  /** A WC-550 sidelite or WC-551 transom ordered as its own line. */
  lite_kind: string;
  swing_kind: string;
  swing_hinge: string;
  width: NumericInputValue;
  height: NumericInputValue;
  qty: NumericInputValue;
  kick_lock: boolean;
  security_bar: boolean;
  /** "" for the included Classic-10 handle, else a priced upgrade ("classic-14"). */
  handle: string;
  /** Prairie grilles between the glass of a sliding door. */
  door_grilles: boolean;
};

type Props = {
  catalog: QuoteCatalog;
  value: PatioDoorValue;
  onChange: (patch: Partial<PatioDoorValue>) => void;
  colours: string[];
  price: ConfiguratorPrice;
  location: string;
  onLocationChange: (value: string) => void;
  primaryAction?: { label: string; onClick: () => void; disabled?: boolean };
  editingLabel?: string | null;
};

// Same four steps, in the same order, as the window configurator.
const STEPS = [
  { id: "layout", label: "Layout", hint: "Pick the door and its size" },
  { id: "sections", label: "Panels", hint: "Choose which panel opens" },
  { id: "sizes", label: "Sizes", hint: "Frame size and quantity" },
  { id: "finish", label: "Glass & finish", hint: "Glass, colour, trim" },
] as const;

const LITE_DEFAULTS: Record<string, { width: number; height: number }> = {
  sidelite: { width: 24, height: 79.5 },
  transom: { width: 72, height: 14 },
};

const HANDLE_LABELS: Record<string, string> = {
  "classic-10": "Classic 10″ (included)",
  "classic-10 key lock": "Classic 10″ with key lock",
  "classic-14": "Classic 14″",
  "roto modern-13 key lock": "Roto Modern 13″ with key lock",
};

export default function PatioDoorConfigurator({ catalog, value, onChange, colours, price, location, onLocationChange, primaryAction, editingLabel }: Props) {
  const [step, setStep] = useState<string>("layout");
  const sliding = value.type === "patio_sliding";
  const lite = value.type === "patio_lite";
  const custom = sliding && value.sliding_custom;
  const sizes = catalog.patio_sliding?.length ? catalog.patio_sliding : SLIDING_FALLBACK;
  const options = catalog.patio_options;
  const row = sizes.find((item) => item.nominal_ft === value.sliding_ft) || sizes[1] || sizes[0];
  const bands = catalog.patio_swing_sizes?.[value.swing_kind] || [];

  const panels = custom ? panelsFor(value.operation) : row.panels;
  const customWidth = Number(value.width) || 0;
  // A custom door is priced as the next standard width up with as many panels.
  const priceRow = custom ? slidingRowFor(sizes, customWidth, panels) || row : row;
  const pairFt = (priceRow.nominal_ft * 2) / priceRow.panels;
  const transom = sliding && value.transom && Number(value.transom_height) > 0 ? Number(value.transom_height) : 0;
  const halfJoint = options ? options.transom_joint_in / 2 : TRANSOM_HALF_JOINT_IN;
  const doorHeight = custom ? (Number(value.height) || 0) - (transom ? transom + halfJoint : 0) : row.frame_height;
  const maxWidth = (options?.custom.max_width_2_panel_in ?? 96) * (panels / 2);
  // A 2-panel door past the maximum is taken with a confirmation and priced at the over-8' rates, up to this (as pricing does).
  const pricedMaxWidth = panels === 2 ? Math.max(maxWidth, options?.custom.priced_max_width_2_panel_in ?? maxWidth) : maxWidth;
  const maxHeight = options?.custom.max_height_in ?? 108;
  const heightBands = options?.custom.height_bands_in ?? [84, 95.625, 107.5, 108];
  const overStandard = custom && panels === 2 && customWidth > priceRow.frame_width + 1e-6;

  const drawingSpec: Record<string, unknown> = sliding
    ? { type: "patio_sliding", operation: value.operation, ...(custom ? { width: value.width, height: value.height } : { nominal_ft: row.nominal_ft }), ...(transom ? { transom_height: transom } : {}) }
    : lite
      ? { type: "patio_lite", width: value.width, height: value.height }
      : { type: "patio_swing", kind: value.swing_kind, hinge: value.swing_hinge, width: value.width, height: value.height };
  const picture = patioDrawing(drawingSpec, sizes)
    || { layout: sliding ? slidingPanels(value.operation) : lite ? { op: "fixed" as const } : swingPanels(value.swing_kind, value.swing_hinge), width: row.frame_width, height: row.frame_height };

  function pickSliding(nominal: number) {
    const next = sizes.find((item) => item.nominal_ft === nominal) || row;
    const operation = next.operations.includes(value.operation) ? value.operation : next.operations[0];
    const patch: Partial<PatioDoorValue> = { type: "patio_sliding", sliding_custom: false, sliding_ft: nominal, operation };
    // Triple and tint are not offered on every size; fall back to regular glass.
    if (!next.triple && value.triple) Object.assign(patch, { triple: false, gas: "argon" });
    if (!next.tint && value.frost_tint) patch.frost_tint = false;
    onChange(patch);
  }

  function pickCustom() {
    // Start from the standard door picked last, so the rep only changes what differs.
    const operation = value.operation === "OXXO" || row.panels === 4 ? "OXXO" : value.operation === "OX" ? "OX" : "XO";
    onChange({ type: "patio_sliding", sliding_custom: true, operation, width: row.frame_width, height: row.frame_height + (transom ? transom + halfJoint : 0) });
  }

  function pickLite(kind: string) {
    onChange({ type: "patio_lite", lite_kind: kind, ...LITE_DEFAULTS[kind], triple: false, gas: "argon", blinds: false });
  }

  function pickSwing(kind: string) {
    const band = catalog.patio_swing_sizes?.[kind]?.[1] || catalog.patio_swing_sizes?.[kind]?.[0];
    onChange({
      type: "patio_swing",
      swing_kind: kind,
      width: band ? Math.min(band.width_to, Math.max(band.width_from, kind === "double" ? 60 : 34)) : kind === "double" ? 60 : 34,
      height: band ? Math.min(band.height_to, Math.max(band.height_from, 80)) : 80,
      gas: "argon",
      blinds: false,
    });
  }

  function setTransom(on: boolean) {
    const height = Number(value.transom_height) > 0 ? Number(value.transom_height) : 14;
    const patch: Partial<PatioDoorValue> = { transom: on, transom_height: height };
    // A custom door's height is the whole frame, so it grows or shrinks with the transom.
    if (custom && Number(value.height) > 0) patch.height = Math.round((Number(value.height) + (on ? 1 : -1) * (height + halfJoint)) * 1000) / 1000;
    onChange(patch);
  }

  function setTransomHeight(next: NumericInputValue) {
    const patch: Partial<PatioDoorValue> = { transom_height: next };
    if (custom && Number(value.height) > 0 && Number(next) > 0) patch.height = Math.round((Number(value.height) - transom + Number(next)) * 1000) / 1000;
    onChange(patch);
  }

  const tripleNote = sliding && !custom && !row.triple ? `Not offered on the ${row.nominal_ft} ft door.` : "";
  const liteName = value.lite_kind === "transom" ? "WC-551 transom" : "WC-550 sidelite";
  const heading = sliding
    ? custom ? `WC-500 custom sliding door` : `WC-500 ${row.nominal_ft} ft sliding door`
    : lite ? liteName : `${value.swing_kind === "double" ? "Double" : "Single"} in-swing patio door`;
  const subheading = sliding
    ? `${OPERATION_TEXT[value.operation] || value.operation} · ${fmtInches(picture.width)}″ × ${fmtInches(picture.height)}″ frame${transom ? " with transom" : ""}`
    : lite ? `Fixed lite · ${value.width}″ × ${value.height}″` : `${value.swing_kind === "double" ? "Both doors swing" : `Hinged ${value.swing_hinge}`} · ${value.width}″ × ${value.height}″`;
  const kindLabel = sliding ? "Sliding" : lite ? (value.lite_kind === "transom" ? "Transom" : "Sidelite") : "Swing";
  const bandIndex = heightBands.findIndex((top) => doorHeight <= top + 1e-6);
  // Within an inch over a price-level cut, a slightly shorter door is a level cheaper.
  const lowerCut = bandIndex > 0 ? heightBands[bandIndex - 1] : undefined;
  const nearCut = lowerCut !== undefined && doorHeight - lowerCut <= 1 + 1e-6;

  const laminatedNote = options && !options.laminated_sizes_ft.includes(pairFt) ? `no Window City price on ${pairFt} ft panels yet.` : undefined;
  const blindsNote = value.triple ? "made in double pane only." : options && !options.blinds_sizes_ft.includes(pairFt) ? `no Window City price on ${pairFt} ft panels yet.` : undefined;
  const grillesPriced = !options || options.prairie_grille_sizes_ft.includes(pairFt);
  const handles = options?.handles?.length ? options.handles : ["classic-10", "classic-14"];

  const doorFlags = sliding
    ? [
      ...(priceRow.tint ? [{ key: "frost_tint" as const, label: "Grey or bronze tint" }] : []),
      { key: "laminated" as const, label: "Laminated inside pane", disabled: laminatedNote },
      { key: "blinds" as const, label: "Blinds between the glass", disabled: blindsNote },
    ]
    : lite
      ? [{ key: "laminated" as const, label: "Laminated inside pane" }, { key: "frost_tint" as const, label: "Tint or privacy glass" }]
      : [];

  return (
    <ConfiguratorShell
      eyebrow="Patio door configurator"
      title={editingLabel || "Design the door"}
      steps={STEPS}
      step={step}
      onStep={setStep}
      noun={lite ? kindLabel.toLowerCase() : "door"}
      price={price}
      qty={Number(value.qty) || 1}
      onQty={(qty) => onChange({ qty })}
      location={location}
      onLocationChange={onLocationChange}
      primaryAction={primaryAction}
      preview={{
        heading,
        subheading,
        badge: `${value.colour_ext}${value.colour_int === "black" ? " in/out" : ""} · ${kindLabel}`,
        drawing: <WindowUnitDrawing layout={picture.layout} width={picture.width} height={picture.height} colour={value.colour_ext} size={420} />,
        hint: sliding ? "Arrows show the sliding panel, viewed from outside." : lite ? "A fixed lite, viewed from outside." : "Swing lines meet at the hinge side, viewed from outside.",
      }}
    >
      {step === "layout" ? (
        <div className="space-y-5">
          <div>
            <SectionTitle>Sliding · 2 panels</SectionTitle>
            <div className="grid grid-cols-3 gap-2">
              {sizes.filter((item) => item.panels === 2).map((item) => (
                <OptionCard key={item.nominal_ft} active={sliding && !custom && value.sliding_ft === item.nominal_ft} onClick={() => pickSliding(item.nominal_ft)} className="flex flex-col items-center p-3">
                  <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={slidingPanels("XO")} width={item.frame_width} height={item.frame_height} colour={value.colour_ext} size={84} showDimensions={false} showIndexes={false} /></span>
                  <span className="mt-2 text-xs font-semibold text-slate-800">{item.nominal_ft} ft</span>
                  <span className="text-[10px] text-slate-500">{fmtInches(item.frame_width)}″ × {fmtInches(item.frame_height)}″</span>
                </OptionCard>
              ))}
            </div>
          </div>
          <div>
            <SectionTitle>Sliding · 4 panels</SectionTitle>
            <div className="grid grid-cols-3 gap-2">
              {sizes.filter((item) => item.panels === 4).map((item) => (
                <OptionCard key={item.nominal_ft} active={sliding && !custom && value.sliding_ft === item.nominal_ft} onClick={() => pickSliding(item.nominal_ft)} className="flex flex-col items-center p-3">
                  <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={slidingPanels("OXXO")} width={item.frame_width} height={item.frame_height} colour={value.colour_ext} size={84} showDimensions={false} showIndexes={false} /></span>
                  <span className="mt-2 text-xs font-semibold text-slate-800">{item.nominal_ft} ft</span>
                  <span className="text-[10px] text-slate-500">{fmtInches(item.frame_width)}″ × {fmtInches(item.frame_height)}″</span>
                </OptionCard>
              ))}
            </div>
          </div>
          <div>
            <SectionTitle>Custom size, sidelites & transoms</SectionTitle>
            <div className="grid grid-cols-3 gap-2">
              <OptionCard active={custom} onClick={pickCustom} className="flex flex-col items-center p-3">
                <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={slidingPanels("XO")} width={84} height={94} colour={value.colour_ext} size={84} showDimensions={false} showIndexes={false} /></span>
                <span className="mt-2 text-xs font-semibold text-slate-800">Custom size</span>
                <span className="text-[10px] text-slate-500">Up to {fmtInches(maxHeight)}″ tall</span>
              </OptionCard>
              {(["sidelite", "transom"] as const).map((kind) => (
                <OptionCard key={kind} active={lite && value.lite_kind === kind} onClick={() => pickLite(kind)} className="flex flex-col items-center p-3">
                  <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={{ op: "fixed" }} width={LITE_DEFAULTS[kind].width} height={LITE_DEFAULTS[kind].height} colour={value.colour_ext} size={84} showDimensions={false} showIndexes={false} /></span>
                  <span className="mt-2 text-xs font-semibold capitalize text-slate-800">{kind}</span>
                  <span className="text-[10px] text-slate-500">{kind === "sidelite" ? "WC-550, beside a door" : "WC-551, on its own"}</span>
                </OptionCard>
              ))}
            </div>
          </div>
          {catalog.patio_swing_kinds.length ? (
            <div>
              <SectionTitle>In-swing garden doors</SectionTitle>
              <div className="grid grid-cols-3 gap-2">
                {catalog.patio_swing_kinds.map((kind) => (
                  <OptionCard key={kind} active={value.type === "patio_swing" && value.swing_kind === kind} onClick={() => pickSwing(kind)} className="flex flex-col items-center p-3">
                    <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={swingPanels(kind, "left")} width={kind === "double" ? 60 : 34} height={80} colour={value.colour_ext} size={84} showDimensions={false} showIndexes={false} /></span>
                    <span className="mt-2 text-xs font-semibold capitalize text-slate-800">{kind} swing</span>
                  </OptionCard>
                ))}
              </div>
            </div>
          ) : null}
          <p className="text-[11px] text-slate-500">A transom above a sliding door is added in the Sizes step. A transom ordered on its own is the Transom card.</p>
        </div>
      ) : null}

      {step === "sections" ? (
        <div className="space-y-4">
          <div className="rounded-xl bg-brand-50/70 px-4 py-3 text-sm text-brand-900">Operation is as viewed from outside.</div>
          {sliding ? (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              {(custom ? ["XO", "OX", "OXXO"] : row.operations).map((operation) => (
                <OptionCard key={operation} active={value.operation === operation} onClick={() => onChange({ operation })} className="flex flex-col items-center p-3">
                  <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={slidingPanels(operation)} width={custom ? picture.width : row.frame_width} height={custom ? doorHeight || row.frame_height : row.frame_height} colour={value.colour_ext} size={96} showDimensions={false} showIndexes={false} /></span>
                  <span className="mt-2 text-xs font-semibold text-slate-800">{OPERATION_TEXT[operation] || operation}</span>
                  {custom ? <span className="text-[10px] text-slate-500">{panelsFor(operation)} panels</span> : null}
                </OptionCard>
              ))}
            </div>
          ) : lite ? (
            <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">A fixed lite: nothing opens.{value.lite_kind === "transom" ? "" : " Sidelite glass is always tempered."}</p>
          ) : value.swing_kind === "double" ? (
            <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600">Both doors swing in, hinged on the outer jambs.</p>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              {(["left", "right"] as const).map((hinge) => (
                <OptionCard key={hinge} active={value.swing_hinge === hinge} onClick={() => onChange({ swing_hinge: hinge })} className="flex flex-col items-center p-3">
                  <span className="flex h-24 w-full items-center justify-center"><WindowUnitDrawing layout={swingPanels("single", hinge)} width={34} height={80} colour={value.colour_ext} size={84} showDimensions={false} showIndexes={false} /></span>
                  <span className="mt-2 text-xs font-semibold capitalize text-slate-800">{hinge} hinge</span>
                </OptionCard>
              ))}
            </div>
          )}
        </div>
      ) : null}

      {step === "sizes" ? (
        <div className="space-y-5">
          {sliding && !custom ? (
            <div className="rounded-2xl border border-slate-200 bg-white p-4">
              <p className="text-sm font-semibold text-slate-800">{row.nominal_ft} ft · {row.panels} panels</p>
              <p className="mt-1 text-2xl font-semibold tabular-nums text-slate-900">{fmtInches(row.frame_width)}″ × {fmtInches(row.frame_height)}″</p>
              <p className="mt-1 text-xs text-slate-500">Door frame size, as ordered. Pick another size or a custom size in the Layout step.</p>
            </div>
          ) : sliding ? (
            <>
              <div className="grid grid-cols-2 gap-3">
                <InchInput label="Overall frame width" value={value.width} onChange={(width) => onChange({ width })} />
                <InchInput label={transom ? "Overall height, transom included" : "Frame height"} value={value.height} onChange={(height) => onChange({ height })} />
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-xs text-slate-600">
                <p>Priced as a custom {panels}-panel door{overStandard ? `, over ${fmtInches(priceRow.frame_width)}″ wide` : ` (${priceRow.nominal_ft} ft rates)`}; door height {doorHeight > 0 ? `${fmtInches(doorHeight)}″` : "—"}{bandIndex >= 0 ? `, price level ${bandIndex === 0 ? `up to ${fmtInches(heightBands[0])}″` : `${fmtInches(heightBands[bandIndex - 1])}–${fmtInches(heightBands[bandIndex])}″`}` : ""}.</p>
                {customWidth > pricedMaxWidth + 1e-6
                  ? <p className="mt-1 font-semibold text-rose-700">Window City&apos;s largest {panels}-panel door is {fmtInches(maxWidth)}″ wide{pricedMaxWidth > maxWidth ? ` (${fmtInches(pricedMaxWidth)}″ has been built and priced)` : ""}.</p>
                  : customWidth > maxWidth + 1e-6
                    ? <p className="mt-1 font-semibold text-amber-800">Over Window City&apos;s {fmtInches(maxWidth)}″ maximum: Cantor asks to confirm it, and a 101″ door was built and billed at these rates. Check with Window City before ordering.</p>
                    : null}
                {doorHeight > maxHeight + 1e-6 ? <p className="mt-1 font-semibold text-rose-700">Window City&apos;s tallest door is {fmtInches(maxHeight)}″.</p> : null}
                {overStandard ? <p className="mt-1 font-semibold text-amber-800">Over {fmtInches(priceRow.frame_width)}″ wide is Window City&apos;s highest door price: {fmtInches(priceRow.frame_width)}″ or narrower costs far less.</p> : null}
                {nearCut && doorHeight <= maxHeight + 1e-6 ? <p className="mt-1 font-semibold text-amber-800">A door height of {fmtInches(lowerCut ?? 0)}″ or less is one price level cheaper.</p> : null}
              </div>
            </>
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3">
                <InchInput label="Frame width" value={value.width} onChange={(width) => onChange({ width })} />
                <InchInput label="Frame height" value={value.height} onChange={(height) => onChange({ height })} />
              </div>
              {lite ? <p className="text-xs text-slate-500">{liteName}: billed on at least {options?.lite_min_sqft ?? 10} sq ft.</p> : null}
              {!lite && bands.length ? <p className="text-xs text-slate-500">Priced sizes: {bands.map((band) => `${fmtInches(band.width_from)}–${fmtInches(band.width_to)}″ wide × ${fmtInches(band.height_from)}–${fmtInches(band.height_to)}″ high`).join("; ")}.</p> : null}
            </>
          )}
          {sliding ? (
            <div className="space-y-3">
              <OptionCard active={value.transom} onClick={() => setTransom(!value.transom)} className="w-full p-3 sm:w-1/2">
                <p className="pr-6 text-sm font-semibold text-slate-900">Transom above</p>
                <p className="text-[11px] text-slate-500">Fixed WC-551 transom on a steel mullion{transom ? `, ${fmtInches(transom)}″ high` : ""}.</p>
              </OptionCard>
              {value.transom ? (
                <div className="max-w-[12rem]"><InchInput label="Transom height" value={value.transom_height} onChange={setTransomHeight} hint={custom ? "The overall height grows with it." : undefined} /></div>
              ) : null}
            </div>
          ) : null}
          <Stepper label="Quantity" value={Number(value.qty) || 1} onChange={(qty) => onChange({ qty })} min={1} max={99} />
        </div>
      ) : null}

      {step === "finish" ? (
        <FinishStep
          catalog={catalog}
          value={value}
          // Blinds between the glass are made in double pane only.
          onChange={(patch) => onChange(patch.triple ? { ...patch, blinds: false } : patch)}
          colours={colours}
          glass={DOOR_GLASS}
          unavailableGlass={tripleNote ? { triple: tripleNote } : {}}
          gases={sliding && value.triple
            ? [{ id: "argon", label: "Argon" }, { id: "50/50", label: "50/50 argon-krypton" }, { id: "krypton", label: "Krypton" }]
            : [{ id: "argon", label: "Argon" }]}
          flags={doorFlags}
          coatings={sliding ? DOOR_COATINGS : lite ? undefined : ["loe180"]}
          tints={sliding ? DOOR_TINTS : lite ? undefined : []}
          interiorUnavailable={value.colour_ext !== "white" && value.colour_ext !== "black" ? `A black interior goes with a black exterior (black in / black out).` : null}
          brickmould={{ title: "Brickmould", detail: sliding ? "EP326, installed on the head and both jambs" : lite ? "EP326, installed all round" : "Installed on the head and both jambs" }}
          jambProduct="patio"
          paint={sliding ? {
            exterior: "Door and screen frame, priced by door width (price book; confirm with Window City)",
            interior: null,
            interiorUnavailable: "Window City paints patio doors on the outside only",
            brickmould: "One charge for the brickmould",
          } : null}
          extraTrim={sliding ? (
            <div className="space-y-3">
              <div className="grid gap-2 sm:grid-cols-2">
                <OptionCard active={value.kick_lock} onClick={() => onChange({ kick_lock: !value.kick_lock })} className="p-3">
                  <p className="pr-6 text-sm font-semibold text-slate-900">Kick lock</p>
                  <p className="text-[11px] text-slate-500">Foot-operated security lock{panels === 4 ? ", one per sliding panel" : ""}.</p>
                </OptionCard>
                <OptionCard active={value.security_bar} onClick={() => onChange({ security_bar: !value.security_bar })} className="p-3">
                  <p className="pr-6 text-sm font-semibold text-slate-900">Security bar</p>
                  <p className="text-[11px] text-slate-500">Fold-down bar that blocks the sliding panel{panels === 4 ? ", one per sliding panel" : ""}.</p>
                </OptionCard>
                <OptionCard active={value.door_grilles} disabled={!grillesPriced && !value.door_grilles} onClick={() => onChange({ door_grilles: !value.door_grilles })} className="p-3">
                  <p className="pr-6 text-sm font-semibold text-slate-900">Prairie grilles</p>
                  <p className="text-[11px] text-slate-500">{grillesPriced ? "Between the glass, a bar near each edge." : `No Window City price on ${pairFt} ft panels yet; quote by hand.`}</p>
                </OptionCard>
              </div>
              <ChipGroup
                label="Handle"
                options={handles.map((id) => ({ id, label: HANDLE_LABELS[id] || id }))}
                value={value.handle || "classic-10"}
                onChange={(handle) => onChange({ handle: handle === "classic-10" ? "" : handle })}
              />
            </div>
          ) : null}
        />
      ) : null}
    </ConfiguratorShell>
  );
}

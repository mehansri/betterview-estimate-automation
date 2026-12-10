import { finishHex, type DoorDrawingProps } from "@/components/DoorDrawing";
import { glassDesignKey } from "@/lib/doorGlass";
import { doorFace, sideliteFace } from "@/lib/doorFaces";
import { stainKey } from "@/lib/palmaColours";
import { configurationOf, heightInches, materialOf, modelOf, type PipelineCatalog, type PipelineSelection, sideliteDrawWidth } from "@/lib/doorPipeline";

/**
 * The drawing of a door being configured, from its selection: what the configurator's preview and the customer
 * walkthrough draw. Seen from outside (the estimate's view) or from the hallway. Size and dimensions are the caller's.
 */
export function selectionDrawingProps(catalog: PipelineCatalog, value: PipelineSelection, view: "outside" | "inside" = "outside"): Omit<DoorDrawingProps, "size"> {
  const layout = configurationOf(catalog, value);
  const material = materialOf(catalog, value);
  const model = modelOf(catalog, value);
  const frameSide = value.colours.frame.mode === "split" ? value.colours.frame.exterior : value.colours.exterior;
  const frameColour = value.material === "steel" && value.colours.frame.mode === "match" && value.colours.exterior?.type !== "painted" ? "#f8fafc" : finishHex(frameSide?.type, frameSide?.colour);
  // Seen from inside: the inside colour on the slab, and the frame's inside (its own when split, else the door's inside).
  const insideSide = value.colours.interior;
  const frameInside = value.colours.frame.mode === "split" ? value.colours.frame.interior : insideSide;
  const seen = view === "inside"
    ? {
        side: insideSide,
        frameSide: frameInside,
        frameColour: value.material === "steel" && value.colours.frame.mode === "match" && insideSide?.type !== "painted" ? "#f8fafc" : finishHex(frameInside?.type, frameInside?.colour),
      }
    : { side: value.colours.exterior, frameSide, frameColour };
  const modelLabel = model?.label || material?.models.find((item) => item.key === value.model)?.label || "";
  const sideliteGlass = (value.glass.sidelites || []).map((part) => (part.glazed ? { size: part.size, family: part.family, design: part.family === "decorative" ? glassDesignKey(part.design) : undefined } : null));
  const slabWidth = value.custom_size.enabled && value.custom_size.width_in ? value.custom_size.width_in : value.width || 36;
  return {
    doors: layout?.doors ?? 1,
    sidelites: layout?.sidelites ?? 0,
    transom: layout?.transom ?? false,
    width: slabWidth,
    heightIn: value.custom_size.enabled && value.custom_size.height_in ? value.custom_size.height_in : heightInches(catalog, value.height),
    heightLabel: value.height,
    model: modelLabel,
    face: doorFace(value.material, value.model, value.slab_design)?.elements,
    doorGlass: value.glass.door.glazed ? { size: value.glass.door.size, family: value.glass.door.family, design: value.glass.door.family === "decorative" ? glassDesignKey(value.glass.door.design) : undefined } : null,
    sideliteGlass,
    transomGlass: value.glass.transom?.glass,
    slabColour: seen.side?.type ? finishHex(seen.side.type, seen.side.colour) : "#e2e8f0",
    frameColour: seen.frameColour,
    lock: value.standard.lock,
    pullBarIn: value.standard.lock === "pull_bar" ? value.standard.pull_bar?.length_in ?? 36 : undefined,
    sideliteWidth: sideliteDrawWidth(value),
    transomHeight: value.glass.transom?.height_in ?? catalog.default_transom_height,
    sideliteFaces: (value.glass.sidelites || []).map((part) => (sideliteFace(value.material, part.model, sideliteDrawWidth(value)) ?? sideliteFace("fiberglass", part.model, sideliteDrawWidth(value)) ?? sideliteFace("steel", part.model, sideliteDrawWidth(value)))?.elements ?? null),
    grain: seen.side?.type === "stained",
    // A woodgrain fiberglass skin painted (or white): its oak grain shows through (pipeline.door_drawing paint_grain).
    paintGrain: value.material === "fiberglass" && Boolean(model) && !model?.smooth && Boolean(seen.side?.type) && seen.side?.type !== "stained",
    stain: stainKey(seen.side?.type, seen.side?.colour),
    frameStain: value.material === "steel" && value.colours.frame.mode === "match" ? null : stainKey(seen.frameSide?.type, seen.frameSide?.colour),
    hingeSide: value.standard.hinge_side,
    inside: view === "inside",
  };
}

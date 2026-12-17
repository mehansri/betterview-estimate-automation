import { DoorGeometryDrawing } from "@/components/DoorDrawing";
import { doorCardHeading } from "@/components/estimate/DoorOpeningCard";
import type { DoorOptionOpening, DoorOptions, TierSummary } from "@/lib/api";

type OptionTier = Pick<TierSummary, "id" | "name" | "description" | "subtotal" | "hst" | "total"> & { error?: string; customer_note?: string };

/** The doors only one option has (what the customer is choosing between), for each door option. */
export function doorOptionCards(doorOptions: DoorOptions, tiers: OptionTier[]) {
  return doorOptions.option_ids
    .map((id) => tiers.find((tier) => tier.id === id && !tier.error))
    .filter((tier): tier is OptionTier => Boolean(tier))
    .map((tier) => ({
      tier,
      doors: doorOptions.openings.filter((opening) => !opening.in_every_option && opening.options.some((option) => option.id === tier.id)),
    }));
}

/** "Option A · Front entry", or "Item 3 · Side door · in every option" for a door every option has. */
export function doorOptionKicker(opening: DoorOptionOpening, index: number): string {
  const place = (opening.location || "").trim();
  if (opening.in_every_option) return [`Item ${index}`, place, "in every option"].filter(Boolean).join(" · ");
  return [opening.options.map((option) => option.name).join(" / "), place].filter(Boolean).join(" · ");
}

/** "$1,340.38 more than Option A": what an option adds or saves beside the first one (option_difference() in the PDF). */
export function optionDifference(tier: { total?: number | null }, first: { name: string; total?: number | null } | undefined, money: (value: number) => string): string | null {
  if (!first || tier === first || tier.total == null || first.total == null) return null;
  const more = tier.total - first.total;
  if (Math.abs(more) < 0.5) return null;
  return `${money(Math.abs(more))} ${more > 0 ? "more" : "less"} than ${first.name === "As quoted" ? "as quoted" : first.name}`;
}

/** What sets an option apart from the others, as a short list. */
export function OptionDifferences({ lines }: { lines?: string[] }) {
  if (!lines?.length) return null;
  return (
    <ul className="door-option-differences">
      {lines.map((line) => <li key={line}>{line}</li>)}
    </ul>
  );
}

/**
 * The options to choose from, each a card with its price, as option_card() in the PDF and the cards on the
 * customer's page: options about the windows and options about the door under their own headings when there are both.
 */
export function OptionCards({ doorOptions, tiers, reasons, quotedId, taxLabel, money }: {
  /** Doors offered as options: their cards show the door. */
  doorOptions?: DoorOptions | null;
  tiers: OptionTier[];
  /** What each option's windows do that the others' don't, by option. */
  reasons?: Record<string, string[]>;
  /** The option the prices further down are for. */
  quotedId?: string | null;
  taxLabel: string;
  money: (value: number | null | undefined) => string;
}) {
  const doorCards = doorOptions ? doorOptionCards(doorOptions, tiers) : [];
  const doorOf = new Map(doorCards.map(({ tier, doors }) => [tier.id, doors[0]]));
  const others = tiers.filter((tier) => !doorOf.has(tier.id));
  const doors = tiers.filter((tier) => doorOf.has(tier.id));
  const groups = [{ label: "Windows", tiers: others }, { label: "Door", tiers: doors }].filter((group) => group.tiers.length);
  return (
    <>
      {groups.map((group) => (
        <div key={group.label} className="estimate-option-group">
          {groups.length > 1 ? <h3 className="estimate-subheading"><span>{group.label}</span></h3> : null}
          <div className={`estimate-cards ${cardColumns(group.tiers.length)}`}>
            {group.tiers.map((tier) => {
              const door = doorOf.get(tier.id);
              const more = optionDifference(tier, group.tiers[0], money);
              const heading = door ? doorCardHeading(door, 1) : null;
              // What the layout is comes from the drawing itself, so the caption can't disagree with it.
              const facts = [door?.drawing?.layout_caption, heading?.sub.replace(/^To supply and install · /, "")].filter(Boolean).join(" · ");
              return (
                <div key={tier.id} className="estimate-card">
                  {door?.drawing ? <div className="estimate-card-drawing"><DoorGeometryDrawing geometry={door.drawing} size={180} dimensions title={`${tier.name}, viewed from outside`} /></div> : null}
                  <div className="estimate-card-text">
                    <h4 className="estimate-option-name">{tier.name}{!doorOptions && quotedId === tier.id ? <small> · detailed below</small> : null}</h4>
                    {tier.description || heading ? <p>{tier.description || heading?.title}</p> : null}
                    {facts ? <p className="estimate-card-fact">{facts}</p> : null}
                    <OptionDifferences lines={reasons?.[tier.id]} />
                    {tier.customer_note ? <p className="estimate-option-note">{tier.customer_note}</p> : null}
                    <OptionDifferences lines={doorOptions?.differences?.[tier.id]} />
                  </div>
                  <div className="estimate-card-price"><p><strong>{money(tier.total)}</strong>{more ? <span className="estimate-option-more">{more}</span> : null}<small>Tax included ({money(tier.subtotal)} + {money(tier.hst)} {taxLabel})</small></p></div>
                </div>
              );
            })}
          </div>
        </div>
      ))}
      <p className="estimate-small">
        Each option&apos;s price includes supply, delivery and installation as described.
        {groups.length > 1 ? " Want one of these windows with another door? Tell us and we'll price that too." : null}
        {doors.length ? " Door drawings show the outside, for illustration. Hinge side and final sizes are confirmed at the site measure." : null}
      </p>
    </>
  );
}

/** Two or three cards a row, so the last one isn't left alone (per_row() in the PDF). */
export function cardColumns(count: number): string {
  return count === 1 || count === 2 || count === 4 ? "estimate-cards-2" : "estimate-cards-3";
}

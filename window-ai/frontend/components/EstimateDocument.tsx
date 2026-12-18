"use client";

import type { CSSProperties } from "react";
import type { CustomerEstimate, CustomerEstimatePricing, EstimateCollectionCopy } from "@/lib/api";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import WindowUnitDrawing from "@/components/WindowUnitDrawing";
import DoorOpeningCard from "@/components/estimate/DoorOpeningCard";
import { WindowLineText, WindowSpecsBox } from "@/components/estimate/WindowSpecs";
import { sharedWindowSpecs, windowCards, windowGroups, windowLineParts } from "@/lib/windowSpecs";
import { OptionCards, cardColumns, doorOptionKicker } from "@/components/estimate/DoorOptions";
import { productTitle } from "@/lib/estimateTitle";
import { layoutFromLegacySpec } from "@/lib/windowLayout";
import { specExteriorColour } from "@/lib/productOptions";
import { paymentAmounts, scheduleTermsLines } from "@/lib/paymentSchedule";

/** As PDF_BRAND in services/estimate_documents.py and the customer's page. */
const BRAND = {
  blue: "#1b74ae",
  navy: "#08243a",
  muted: "#4d6577",
  line: "#cfe0ec",
  soft: "#eef5fb",
};

function money(value: number | undefined | null, currency = "CAD") {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

/** "December 16, 2026"; a time stamp is the day it was in Toronto, as _long_date() in the PDF. */
function dateLabel(value?: string | null) {
  if (!value) return "—";
  const date = value.length > 10 ? new Date(value) : new Date(`${value}T12:00:00Z`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric", timeZone: value.length > 10 ? "America/Toronto" : "UTC" });
}

function Editable({
  value,
  editable,
  onChange,
  placeholder,
  className = "",
}: {
  value: string;
  editable: boolean;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  if (!editable) return <span className={className}>{value || "—"}</span>;
  return (
    <input
      className={`estimate-editable ${className}`}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
    />
  );
}

function EditableArea({
  value,
  editable,
  onChange,
  placeholder,
  className = "",
}: {
  value: string;
  editable: boolean;
  onChange: (value: string) => void;
  placeholder?: string;
  className?: string;
}) {
  if (!editable) return <p className={`whitespace-pre-line ${className}`}>{value || "—"}</p>;
  return (
    <textarea
      className={`estimate-editable estimate-textarea ${className}`}
      value={value}
      placeholder={placeholder}
      onChange={(event) => onChange(event.target.value)}
      rows={3}
    />
  );
}

/** Elevation of a window line: the priced snapshot's geometry, else drawn from the saved spec. */
export function WindowLineSketch({ line, estimate, size = 128, plain = false }: {
  line: Pick<NonNullable<CustomerEstimatePricing["sections"]>["windows"]["lines"][number], "id" | "drawing">;
  estimate: CustomerEstimate;
  size?: number;
  /** Without its measurements (a small picture). */
  plain?: boolean;
}) {
  const spec = estimate.windows.find((item) => item.id === line.id)?.spec as Record<string, unknown> | undefined;
  // Snapshots priced before drawings carried a colour fall back to the saved line's.
  const colour = line.drawing?.exterior_colour || specExteriorColour(spec);
  if (line.drawing) return <WindowUnitDrawing geometry={line.drawing} colour={colour} size={size} showDimensions={!plain} labelPx={9} showIndexes={false} />;
  const drawable = spec ? layoutFromLegacySpec(spec) : null;
  if (!drawable) return null;
  return <WindowUnitDrawing layout={drawable.layout} width={drawable.width} height={drawable.height} grilles={drawable.grilles} colour={colour} size={size} showDimensions={!plain} labelPx={9} showIndexes={false} />;
}

function SubHeading({ amount, note, children }: { amount?: string; note?: string; children: string }) {
  return <h3 className="estimate-subheading"><span>{children}{note ? <small> · {note}</small> : null}</span>{amount ? <span>{amount}</span> : null}</h3>;
}

/** Scope summary and standing features of one collection, after the price. */
function CollectionBlock({ block }: { block: EstimateCollectionCopy }) {
  const [scope, ...colours] = block.summary;
  return (
    <div className="estimate-box estimate-collection">
      <h3>{block.title}</h3>
      {scope ? <p>{scope}</p> : null}
      {colours.length ? <p>{colours.join(" · ")}</p> : null}
      {block.features.length ? <ul className="estimate-bullets estimate-bullets-columns">{block.features.map((line) => <li key={line}>{line}</li>)}</ul> : null}
    </div>
  );
}

export default function EstimateDocument({
  estimate,
  editable,
  onChange,
  onConfigureDoor,
}: {
  estimate: CustomerEstimate;
  editable: boolean;
  onChange: (patch: Partial<CustomerEstimate>) => void;
  /** Open one door opening in the door configurator (internal project page only). */
  onConfigureDoor?: (openingId: string) => void;
}) {
  const pricing = estimate.pricing as CustomerEstimatePricing | null | undefined;
  const sections = pricing?.sections;
  const totals = pricing?.totals;
  const taxLabel = totals?.tax_label || "HST";
  // What every window has is said once above the list; each line keeps its own type, size and sections.
  const windowLineList = sections?.windows?.lines || [];
  const windowSpecs = sharedWindowSpecs(windowLineList.map((line) => line.description || ""));
  // Many windows: grouped by where they are (each group's name, count and subtotal), numbered as on the order.
  const groupedWindows = windowGroups(windowLineList.map((line) => line.location)) ?? [{ label: "", indexes: windowLineList.map((_, index) => index) }];
  // Doors offered as options: every option's door is shown and each option priced, never added up.
  const doorOptions = pricing?.door_options?.openings?.length ? pricing.door_options : null;
  const optionTiers = (pricing?.tiers || []).filter((tier) => !tier.error);
  const copy = estimate.document;
  // Settings → Company; the fallback covers responses from before the API sent it.
  const company = copy?.company ?? { name: "Better View Solutions Inc.", phone: "647-326-0613", email: "sales@betterview.ca", address: "1 Greensboro Dr, Suite 308 · Etobicoke, ON M9W 1C8", website: "" };
  // As document_copy: the draft's schedule, then terms typed before schedules, then the company default.
  const defaultPaymentTerms = copy?.default_payment_terms ?? copy?.payment_terms ?? [];
  const paymentTerms = estimate.payment_schedule?.length
    ? scheduleTermsLines(estimate.payment_schedule)
    : estimate.payment_terms?.trim()
      ? estimate.payment_terms.split("\n").map((line) => line.trim()).filter(Boolean)
      : defaultPaymentTerms;

  // What each payment comes to; terms typed before schedules have no amounts.
  const schedule = estimate.payment_schedule?.length ? estimate.payment_schedule
    : estimate.payment_terms?.trim() ? null
      : copy?.default_payment_schedule ?? copy?.payment_schedule;
  const accepted = estimate.status === "accepted";
  const choosing = !accepted && optionTiers.length > 0;
  const quotedName = optionTiers.find((tier) => tier.id === pricing?.quoted_tier)?.name;
  const deposit = Number(pricing?.deposit || 0);
  const payments = paymentAmounts(schedule, Number(totals?.total || 0), deposit);
  const optionPayments = choosing && schedule?.length
    ? optionTiers.map((tier) => ({ tier, rows: paymentAmounts(schedule, Number(tier.total || 0), Number(tier.deposit ?? deposit)) }))
    : [];
  const kind = accepted ? "Accepted estimate" : estimate.is_preliminary ? "Preliminary estimate" : "Estimate";
  const number = estimate.estimate_number ? `${estimate.estimate_number}${(estimate.revision_number || 1) > 1 ? ` · Rev ${estimate.revision_number}` : ""}` : "";
  const doorOpenings = doorOptions ? [] : sections?.doors?.openings ?? [];
  const adderLines = sections?.adders?.lines ?? [];
  const asCards = groupedWindows.length === 1 && !groupedWindows[0].label && windowCards(windowSpecs.own);
  const acceptedOption = optionTiers.find((tier) => tier.name === estimate.acceptance?.tier_name);
  const gstNumber = copy?.gst_number ? <p className="estimate-small">GST/HST number: {copy.gst_number}</p> : null;

  const placed = windowLineList.some((line) => line.location);
  const windowTable = (indexes: number[]) => (
    <div className="estimate-table-frame"><table className="estimate-table"><thead><tr><th>#</th><th>Description</th>{placed ? <th>Location</th> : null}<th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Amount</th></tr></thead><tbody>
      {indexes.map((index) => {
        const line = windowLineList[index];
        return <tr key={line.id}><td data-label="#">{index + 1}</td><td data-label="Description"><WindowLineText text={windowSpecs.own[index] ?? line.description} energy={line.energy} sketch={<WindowLineSketch line={line} estimate={estimate} />} />{line.price_note ? <span className="estimate-small block">{line.price_note}</span> : null}</td>{placed ? <td data-label="Location">{line.location || "—"}</td> : null}<td data-label="Qty" className="text-right">{line.qty}</td><td data-label="Unit" className="text-right">{money(line.unit_price)}</td><td data-label="Amount" className="text-right font-semibold">{money(line.line_total)}</td></tr>;
      })}
    </tbody></table></div>
  );

  const priceSummary = (
    <div className="estimate-box estimate-price">
      <h3>{accepted && estimate.acceptance?.tier_name ? `${estimate.acceptance.tier_name} summary` : choosing && quotedName ? `${quotedName} summary` : choosing ? "Price as listed above" : "Price summary"}</h3>
      <dl>
        {(totals?.base_subtotal || 0) > (totals?.subtotal || 0) + 0.01 ? <div><dt>Original subtotal</dt><dd>{money(totals?.base_subtotal)}</dd></div> : null}
        {(totals?.discount || 0) > 0 ? <div><dt>Offer discount</dt><dd>−{money(totals?.discount)}</dd></div> : null}
        <div><dt>Subtotal</dt><dd>{money(totals?.subtotal)}</dd></div>
        {totals?.tax_lines?.length
          ? totals.tax_lines.map((tax) => <div key={tax.label}><dt>{tax.label}</dt><dd>{money(tax.amount)}</dd></div>)
          : <div><dt>HST</dt><dd>{money(totals?.hst)}</dd></div>}
        <div className="estimate-price-total"><dt>Total</dt><dd>{money(totals?.total)}</dd></div>
        {payments.map((payment) => <div key={payment.label}><dt>{payment.percent} {payment.label}</dt><dd>{money(payment.amount)}</dd></div>)}
        {deposit > 0 && !payments.length ? <div><dt>Deposit due on acceptance</dt><dd>{money(deposit)}</dd></div> : null}
      </dl>
      {gstNumber}
    </div>
  );

  const optionPaymentTable = optionPayments[0]?.rows.length ? (
    <div className="estimate-table-frame"><table className="estimate-table">
      <thead><tr><th>Option</th>{optionPayments[0].rows.map((payment) => <th key={payment.label} className="text-right">{payment.percent} {payment.label}</th>)}<th className="text-right">Total</th></tr></thead>
      <tbody>{optionPayments.map(({ tier, rows }) => (
        <tr key={tier.id}><td data-label="Option">{tier.name}</td>{rows.map((payment) => <td key={payment.label} data-label={`${payment.percent} ${payment.label}`} className="text-right">{money(payment.amount)}</td>)}<td data-label="Total" className="text-right font-semibold">{money(tier.total)}</td></tr>
      ))}</tbody>
    </table></div>
  ) : null;

  const paymentNotes = (
    <div className="estimate-payment-notes">
      {/* Chosen with the Terms of payment picker in the project details, so the CRM bills the same schedule. */}
      {paymentTerms.length ? <div><p className="estimate-section-label">Terms of payment</p>{paymentTerms.map((line) => <p key={line}>{line}</p>)}</div> : null}
      {pricing?.financing?.options?.length ? (
        <div>
          <p className="estimate-section-label">Financing available</p>
          <p>{pricing.financing.options.map((option) => `${option.months} months: ${money(option.monthly_payment)}/mo`).join(" · ")} at {pricing.financing.apr_percent}% APR.</p>
          <p className="estimate-small">{pricing.financing.disclaimer}</p>
        </div>
      ) : null}
      {doorOptions ? gstNumber : null}
    </div>
  );

  return (
    <article className="estimate-document" style={{ "--estimate-blue": BRAND.blue, "--estimate-navy": BRAND.navy, "--estimate-muted": BRAND.muted, "--estimate-line": BRAND.line, "--estimate-soft": BRAND.soft } as CSSProperties}>
      <header className="estimate-header">
        <img src="/branding/better-view-solutions.png" alt={company.name} className="estimate-logo" />
        <div className="estimate-kind"><p>{kind}</p>{number ? <p className="estimate-number">{number}</p> : null}</div>
        <p className="estimate-contact">{[company.phone, company.email, company.address, copy?.gst_number ? `GST/HST No. ${copy.gst_number}` : ""].filter(Boolean).map((item) => <span key={item}>{item}</span>)}</p>
      </header>

      <section className="estimate-intro">
        <div className="min-w-0">
          <h1>{productTitle(windowLineList, doorOptions?.openings ?? doorOpenings)}</h1>
          <div className="estimate-customer"><span>Prepared for</span> <Editable value={estimate.customer_name} editable={editable} onChange={(value) => onChange({ customer_name: value })} placeholder="Customer name" /></div>
          {editable || estimate.company_name ? <Editable value={estimate.company_name} editable={editable} onChange={(value) => onChange({ company_name: value })} placeholder="Company name (optional)" /> : null}
          {editable ? (
            <AddressAutocomplete
              className="estimate-editable estimate-textarea"
              multiline
              rows={2}
              value={estimate.project_address}
              onChange={(value) => onChange({ project_address: value })}
              placeholder="Project address"
            />
          ) : estimate.project_address ? <p className="whitespace-pre-line">{estimate.project_address}</p> : null}
          {editable || estimate.email || estimate.phone ? (
            <div className="estimate-reach">
              {editable || estimate.email ? <Editable value={estimate.email} editable={editable} onChange={(value) => onChange({ email: value })} placeholder="Email address" /> : null}
              {editable || estimate.phone ? <Editable value={estimate.phone} editable={editable} onChange={(value) => onChange({ phone: value })} placeholder="Phone number" /> : null}
            </div>
          ) : null}
        </div>
        <dl className="estimate-box estimate-facts">
          {editable || estimate.project_name ? <div><dt>Project</dt><dd><Editable value={estimate.project_name} editable={editable} onChange={(value) => onChange({ project_name: value })} placeholder="Project name" /></dd></div> : null}
          {([["Estimate date", "estimate_date"], ["Valid until", "valid_until"]] as const).map(([label, key]) => (
            <div key={key}><dt>{label}</dt><dd>
              {/* Dates read as they print; the picker opens on them. */}
              {editable ? <input type="date" className="estimate-editable" aria-label={label} value={estimate[key]?.slice(0, 10) || ""} onChange={(event) => { if (event.target.value) onChange({ [key]: event.target.value }); }} /> : dateLabel(estimate[key])}
            </dd></div>
          ))}
          {editable || estimate.salesperson ? <div><dt>Salesperson</dt><dd><Editable value={estimate.salesperson} editable={editable} onChange={(value) => onChange({ salesperson: value })} placeholder="Salesperson" /></dd></div> : null}
        </dl>
      </section>

      {estimate.acceptance ? (
        <section className="estimate-accepted">
          <svg aria-hidden="true" viewBox="0 0 20 20"><circle cx="10" cy="10" r="10" fill="#0b6b45" /><path d="m5.6 10 3 3.2 5.8-6.4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
          <div>
            <h3>Accepted by {estimate.acceptance.name} on {dateLabel(estimate.acceptance.accepted_at)}</h3>
            {estimate.acceptance.tier_name ? <p>{estimate.acceptance.tier_name}{acceptedOption?.description ? `: ${acceptedOption.description}` : ""}</p> : null}
            {acceptedOption?.customer_note ? <p>{acceptedOption.customer_note}</p> : null}
            {estimate.acceptance.total != null ? <p>{money(estimate.acceptance.total)}, tax included</p> : null}
          </div>
        </section>
      ) : null}

      {estimate.is_preliminary ? (
        <section className="estimate-box estimate-preliminary">
          <h3>Preliminary: subject to site measure</h3>
          <p>{estimate.home_model_id ? "Window and door sizes are based on the builder's plans for this home model." : "The sizes in this estimate are approximate."} Final sizes and pricing will be confirmed after we measure your home.</p>
        </section>
      ) : null}

      {editable || estimate.description ? (
        <section>
          <p className="estimate-section-label">Project description</p>
          <EditableArea value={estimate.description} editable={editable} onChange={(value) => onChange({ description: value })} placeholder="Add a short description of the work included in this estimate." />
        </section>
      ) : null}

      {choosing ? (
        <section>
          <h2>Choose your option</h2>
          <OptionCards doorOptions={doorOptions} tiers={optionTiers} reasons={copy?.option_reasons} quotedId={pricing?.quoted_tier} taxLabel={taxLabel} money={money} />
        </section>
      ) : null}

      {!sections ? <div className="estimate-empty-state">Price the project to populate the customer-facing estimate.</div> : null}

      {windowLineList.length || doorOptions || doorOpenings.length || adderLines.length ? (
        <section className="estimate-included">
          <h2>What&apos;s included</h2>
          {sections && windowLineList.length ? (
            <div>
              <SubHeading amount={money(sections.windows.base_subtotal ?? sections.windows.subtotal)}>Windows</SubHeading>
              <WindowSpecsBox shared={windowSpecs.shared} />
              {asCards ? (
                <div className={`estimate-cards ${cardColumns(windowLineList.length)}`}>
                  {windowLineList.map((line, index) => {
                    const { type, detail } = windowLineParts(windowSpecs.own[index] ?? line.description);
                    const sketch = WindowLineSketch({ line, estimate });
                    return (
                      <div key={line.id} className="estimate-card">
                        {sketch ? <div className="estimate-card-drawing">{sketch}</div> : null}
                        <div className="estimate-card-text">
                          <h4><span>{line.location || type || "Window"}</span><span>{index + 1}</span></h4>
                          {line.location ? <p className="window-line-type">{type}</p> : null}
                          {detail ? <p>{detail}</p> : null}
                          {line.energy ? <p className="estimate-card-fact">{line.energy}</p> : null}
                          {line.price_note ? <p className="estimate-card-fact">{line.price_note}</p> : null}
                        </div>
                        <div className="estimate-card-price"><p><strong>{money(line.line_total)}</strong></p><small>{line.qty > 1 ? `${line.qty} × ${money(line.unit_price)}` : "Qty 1"}</small></div>
                      </div>
                    );
                  })}
                </div>
              ) : groupedWindows.map((group) => (
                <div key={group.label || "all"} className="estimate-window-group">
                  {group.label ? <SubHeading note={`${group.indexes.length} window${group.indexes.length === 1 ? "" : "s"}`} amount={money(group.indexes.reduce((sum, i) => sum + Number(windowLineList[i].line_total || 0), 0))}>{group.label}</SubHeading> : null}
                  {windowTable(group.indexes)}
                </div>
              ))}
            </div>
          ) : null}

          {doorOptions ? (
            <div>
              <SubHeading>Your door options</SubHeading>
              {doorOptions.openings.map((opening, openingIndex) => (
                <DoorOpeningCard
                  key={opening.id}
                  opening={opening}
                  index={openingIndex + 1}
                  kicker={doorOptionKicker(opening, openingIndex + 1)}
                  everyOption={opening.in_every_option}
                  price={money(opening.base_subtotal ?? opening.subtotal)}
                  taxLabel={taxLabel}
                  onConfigure={onConfigureDoor && estimate.doors.some((door) => door.id === opening.id) ? () => onConfigureDoor(opening.id) : undefined}
                />
              ))}
            </div>
          ) : sections && doorOpenings.length ? (
            <div>
              <SubHeading amount={money(sections.doors.base_subtotal ?? sections.doors.subtotal)}>{doorOpenings.length > 1 ? "Doors" : "Door"}</SubHeading>
              {doorOpenings.map((opening, openingIndex) => (
                <DoorOpeningCard
                  key={opening.id}
                  opening={opening}
                  index={openingIndex + 1}
                  price={money(opening.base_subtotal ?? opening.subtotal)}
                  taxLabel={taxLabel}
                  onConfigure={onConfigureDoor && estimate.doors.some((door) => door.id === opening.id) ? () => onConfigureDoor(opening.id) : undefined}
                />
              ))}
            </div>
          ) : null}

          {sections?.adders && adderLines.length ? (
            <div>
              <SubHeading amount={money(sections.adders.subtotal)}>Additional work</SubHeading>
              <div className="estimate-table-frame"><table className="estimate-table"><thead><tr><th>Description</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Amount</th></tr></thead><tbody>
                {adderLines.map((line) => <tr key={line.id}><td data-label="Description">{line.name}{line.note ? <span className="estimate-small block">{line.note}</span> : null}</td><td data-label="Qty" className="text-right">{line.qty}</td><td data-label="Unit" className="text-right">{money(line.unit_price)}</td><td data-label="Amount" className="text-right font-semibold">{money(line.line_total)}</td></tr>)}
              </tbody></table></div>
            </div>
          ) : null}
        </section>
      ) : null}

      {/* Doors offered as options carry their totals on their own cards; everything else is added up here. */}
      {doorOptions ? (
        <section className="estimate-payment estimate-payment-options">{paymentNotes}{optionPaymentTable}</section>
      ) : (
        <section className="estimate-payment">
          <div className="estimate-payment-side">{paymentNotes}{optionPaymentTable}</div>
          {priceSummary}
        </section>
      )}

      {copy?.collections?.length ? (
        <section className="estimate-collections">
          <h2>{windowLineList.length ? "About your windows" : "About your products"}</h2>
          {copy.collections.map((block) => <CollectionBlock key={block.key} block={block} />)}
        </section>
      ) : null}

      {copy?.general_notes?.length ? (
        <section><p className="estimate-section-label">General notes</p><ul className="estimate-bullets estimate-bullets-columns">{copy.general_notes.map((line) => <li key={line}>{line}</li>)}</ul></section>
      ) : null}

      <section className="estimate-copy-grid">
        {editable || estimate.notes ? <div><p className="estimate-section-label">Notes</p><EditableArea value={estimate.notes} editable={editable} onChange={(value) => onChange({ notes: value })} placeholder="Optional project notes" /></div> : null}
        <div><p className="estimate-section-label">Terms</p><EditableArea value={estimate.terms} editable={editable} onChange={(value) => onChange({ terms: value })} placeholder="Estimate terms" /></div>
      </section>

      {choosing ? (
        <section className="estimate-ticks">
          <p className="estimate-section-label">Tick the option you choose</p>
          <ul>{optionTiers.map((tier) => <li key={tier.id}><strong>{tier.name}</strong> {money(tier.total)}</li>)}</ul>
        </section>
      ) : null}

      <section className="estimate-signatures">
        <div><p className="estimate-section-label">Client signature</p>{estimate.acceptance ? <p>{estimate.acceptance.name}, {dateLabel(estimate.acceptance.accepted_at)}</p> : null}</div>
        {!estimate.acceptance ? <div><p className="estimate-section-label">Sales rep signature</p></div> : null}
      </section>

      <footer className="estimate-footer">
        <span>{[company.name, company.website || company.email.split("@")[1]].filter(Boolean).join(" · ")}</span>
        <span>{[company.phone, company.email].filter(Boolean).join(" · ")}</span>
      </footer>
    </article>
  );
}

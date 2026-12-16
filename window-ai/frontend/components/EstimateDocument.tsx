"use client";

import { Fragment, type CSSProperties } from "react";
import type { CustomerEstimate, CustomerEstimatePricing, EstimateCollectionCopy } from "@/lib/api";
import AddressAutocomplete from "@/components/AddressAutocomplete";
import WindowUnitDrawing from "@/components/WindowUnitDrawing";
import DoorOpeningCard from "@/components/estimate/DoorOpeningCard";
import { WindowLineText, WindowSpecsBox } from "@/components/estimate/WindowSpecs";
import { sharedWindowSpecs, windowGroups } from "@/lib/windowSpecs";
import { DoorOptionsStrip, OptionsPricingTable, doorOptionKicker } from "@/components/estimate/DoorOptions";
import { layoutFromLegacySpec } from "@/lib/windowLayout";
import { specExteriorColour } from "@/lib/productOptions";
import { scheduleTermsLines } from "@/lib/paymentSchedule";

const BRAND = {
  blue: "#248fd0",
  navy: "#08243a",
  muted: "#5f7384",
  line: "#d8e7f2",
  soft: "#f2f9fe",
};

function money(value: number | undefined | null, currency = "CAD") {
  return new Intl.NumberFormat("en-CA", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format(Number(value || 0));
}

function dateLabel(value?: string | null) {
  if (!value) return "—";
  const date = new Date(`${value.slice(0, 10)}T00:00:00`);
  return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString("en-CA", { year: "numeric", month: "long", day: "numeric" });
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

/** Scope summary and standing features of one collection, after the totals. */
function CollectionBlock({ block }: { block: EstimateCollectionCopy }) {
  return (
    <div className="estimate-collection">
      <h3>{block.title}</h3>
      {block.summary.map((line) => <p key={line}>{line}</p>)}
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

  return (
    <article className="estimate-document" style={{ "--estimate-blue": BRAND.blue, "--estimate-navy": BRAND.navy, "--estimate-muted": BRAND.muted, "--estimate-line": BRAND.line, "--estimate-soft": BRAND.soft } as CSSProperties}>
      <header className="estimate-header">
        <div className="estimate-brand-block">
          <img src="/branding/better-view-solutions.png" alt="Better View Solutions" className="estimate-logo" />
          <div className="estimate-brand-copy">
            <p className="estimate-company-name">Better View Solutions Inc.</p>
          </div>
        </div>
        <div className="estimate-title-block">
          <p className="estimate-kicker">Customer document</p>
          <h1>{estimate.status === "accepted" ? "Accepted Estimate" : "Estimate"}</h1>
          {estimate.estimate_number ? <p className="estimate-number">{estimate.estimate_number}</p> : null}
        </div>
      </header>

      <div className="estimate-contact-bar">
        <span>{company.phone}</span>
        <span>{company.email}</span>
        <span>{company.address}</span>
        {copy?.gst_number ? <span>GST/HST No. {copy.gst_number}</span> : null}
      </div>

      <section className="estimate-meta-grid">
        <div className="estimate-panel">
          <p className="estimate-section-label">Prepared for</p>
          <div className="estimate-field-large">
            <Editable value={estimate.customer_name} editable={editable} onChange={(value) => onChange({ customer_name: value })} placeholder="Customer name" />
          </div>
          <Editable value={estimate.company_name} editable={editable} onChange={(value) => onChange({ company_name: value })} placeholder="Company name (optional)" />
          <Editable value={estimate.email} editable={editable} onChange={(value) => onChange({ email: value })} placeholder="Email address" />
          <Editable value={estimate.phone} editable={editable} onChange={(value) => onChange({ phone: value })} placeholder="Phone number" />
          {editable ? (
            <AddressAutocomplete
              className="estimate-editable estimate-textarea"
              multiline
              rows={3}
              value={estimate.project_address}
              onChange={(value) => onChange({ project_address: value })}
              placeholder="Project address"
            />
          ) : <p className="whitespace-pre-line">{estimate.project_address || "—"}</p>}
        </div>
        <div className="estimate-panel estimate-project-panel">
          <div className="estimate-detail-row"><span>Project</span><Editable value={estimate.project_name} editable={editable} onChange={(value) => onChange({ project_name: value })} placeholder="Project name" /></div>
          <div className="estimate-detail-row"><span>Estimate date</span><Editable value={estimate.estimate_date} editable={editable} onChange={(value) => onChange({ estimate_date: value })} /></div>
          <div className="estimate-detail-row"><span>Valid until</span><Editable value={estimate.valid_until} editable={editable} onChange={(value) => onChange({ valid_until: value })} /></div>
          <div className="estimate-detail-row"><span>Salesperson</span><Editable value={estimate.salesperson} editable={editable} onChange={(value) => onChange({ salesperson: value })} placeholder="Salesperson" /></div>
        </div>
      </section>

      <section className="estimate-copy-block">
        <p className="estimate-section-label">Project description</p>
        <EditableArea value={estimate.description} editable={editable} onChange={(value) => onChange({ description: value })} placeholder="Add a short description of the work included in this estimate." />
      </section>

      {sections?.windows?.lines?.length ? (
        <section className="estimate-product-section">
          <div className="estimate-section-heading"><div><p className="estimate-section-label">Scope of work</p><h2>Windows</h2></div><span>{money(sections.windows.base_subtotal ?? sections.windows.subtotal)}</span></div>
          <WindowSpecsBox shared={windowSpecs.shared} />
          <table className="estimate-table"><thead><tr><th>#</th><th>Description</th><th>Location</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Amount</th></tr></thead><tbody>
            {groupedWindows.map((group) => (
              <Fragment key={group.label || "all"}>
                {group.label ? (
                  <tr className="estimate-window-group">
                    <td colSpan={5}>{group.label}<span> · {group.indexes.length} window{group.indexes.length === 1 ? "" : "s"}</span></td>
                    <td className="text-right">{money(group.indexes.reduce((sum, i) => sum + Number(windowLineList[i].line_total || 0), 0))}</td>
                  </tr>
                ) : null}
                {group.indexes.map((index) => {
                  const line = windowLineList[index];
                  return <tr key={line.id}><td data-label="#">{index + 1}</td><td data-label="Description"><WindowLineText text={windowSpecs.own[index] ?? line.description} energy={line.energy} sketch={<WindowLineSketch line={line} estimate={estimate} />} /></td><td data-label="Location">{line.location || "—"}</td><td data-label="Qty" className="text-right">{line.qty}</td><td data-label="Unit" className="text-right">{money(line.unit_price)}</td><td data-label="Amount" className="text-right font-semibold">{money(line.line_total)}</td></tr>;
                })}
              </Fragment>
            ))}
          </tbody></table>
        </section>
      ) : null}

      {doorOptions ? (
        <section className="estimate-product-section">
          <div className="estimate-section-heading"><div><p className="estimate-section-label">Choose one</p><h2>Your door options</h2></div></div>
          <DoorOptionsStrip doorOptions={doorOptions} tiers={optionTiers} taxLabel={taxLabel} money={money} />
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
        </section>
      ) : sections?.doors?.openings?.length ? (
        <section className="estimate-product-section">
          <div className="estimate-section-heading"><div><p className="estimate-section-label">Scope of work</p><h2>Doors</h2></div><span>{money(sections.doors.base_subtotal ?? sections.doors.subtotal)}</span></div>
          {sections.doors.openings.map((opening, openingIndex) => (
            <DoorOpeningCard
              key={opening.id}
              opening={opening}
              index={openingIndex + 1}
              price={money(opening.base_subtotal ?? opening.subtotal)}
              taxLabel={totals?.tax_label || "HST"}
              onConfigure={onConfigureDoor && estimate.doors.some((door) => door.id === opening.id) ? () => onConfigureDoor(opening.id) : undefined}
            />
          ))}
        </section>
      ) : null}

      {sections?.adders?.lines?.length ? (
        <section className="estimate-product-section">
          <div className="estimate-section-heading"><div><p className="estimate-section-label">Scope of work</p><h2>Additional work</h2></div><span>{money(sections.adders.subtotal)}</span></div>
          <table className="estimate-table"><thead><tr><th>Description</th><th className="text-right">Qty</th><th className="text-right">Unit</th><th className="text-right">Amount</th></tr></thead><tbody>
            {sections.adders.lines.map((line) => <tr key={line.id}><td data-label="Description">{line.name}{line.note ? <span className="block text-xs text-slate-500">{line.note}</span> : null}</td><td data-label="Qty" className="text-right">{line.qty}</td><td data-label="Unit" className="text-right">{money(line.unit_price)}</td><td data-label="Amount" className="text-right font-semibold">{money(line.line_total)}</td></tr>)}
          </tbody></table>
        </section>
      ) : null}

      {!sections ? <div className="estimate-empty-state">Price the project to populate the customer-facing estimate.</div> : null}

      {doorOptions ? (
        <section className="estimate-product-section">
          <div className="estimate-section-heading"><div><p className="estimate-section-label">Pick one option</p><h2>Pricing summary</h2></div></div>
          <OptionsPricingTable tiers={optionTiers} taxLabel={taxLabel} money={money} quotedId={pricing?.selected_tier} differences={doorOptions.differences} />
          {copy?.gst_number ? <p className="estimate-tax-number">GST/HST number: {copy.gst_number}</p> : null}
        </section>
      ) : null}

      <section className={`estimate-totals-block ${doorOptions ? "hidden" : ""}`}>
        {(totals?.base_subtotal || 0) > (totals?.subtotal || 0) + 0.01 ? <div className="estimate-total-line"><span>Original subtotal</span><strong>{money(totals?.base_subtotal)}</strong></div> : null}
        {(totals?.discount || 0) > 0 ? <div className="estimate-total-line"><span>Offer discount</span><strong>−{money(totals?.discount)}</strong></div> : null}
        <div className="estimate-total-line"><span>Subtotal</span><strong>{money(totals?.subtotal)}</strong></div>
        {totals?.tax_lines?.length
          ? totals.tax_lines.map((tax) => <div className="estimate-total-line" key={tax.label}><span>{tax.label}</span><strong>{money(tax.amount)}</strong></div>)
          : <div className="estimate-total-line"><span>HST</span><strong>{money(totals?.hst)}</strong></div>}
        <div className="estimate-total-line estimate-grand-total"><span>Total</span><strong>{money(totals?.total)}</strong></div>
        {pricing?.deposit ? <div className="estimate-total-line"><span>Deposit due on acceptance</span><strong>{money(pricing.deposit)}</strong></div> : null}
        {copy?.gst_number ? <p className="estimate-tax-number">GST/HST number: {copy.gst_number}</p> : null}
      </section>

      {copy?.collections?.length ? (
        <section className="estimate-collections">
          {copy.collections.map((block) => <CollectionBlock key={block.key} block={block} />)}
        </section>
      ) : null}

      {!doorOptions && pricing?.tiers?.some((tier) => !tier.error) ? (
        <section className="estimate-product-section">
          <div className="estimate-section-heading"><div><p className="estimate-section-label">Choose your package</p><h2>Options</h2></div></div>
          <table className="estimate-table"><thead><tr><th>Option</th><th>What changes</th><th className="text-right">Total</th></tr></thead><tbody>
            {pricing.tiers.filter((tier) => !tier.error).map((tier) => <tr key={tier.id}><td data-label="Option" className="font-semibold">{tier.name}{tier.selected ? " (quoted above)" : ""}</td><td data-label="What changes">{tier.description || (tier.customer_note ? null : "—")}{tier.customer_note ? <span className="block text-xs text-slate-500">{tier.customer_note}</span> : null}</td><td data-label="Total" className="text-right font-semibold">{money(tier.total)}</td></tr>)}
          </tbody></table>
        </section>
      ) : null}

      {pricing?.financing?.options?.length ? (
        <section className="estimate-copy-block">
          <p className="estimate-section-label">Financing available</p>
          <p>{pricing.financing.options.map((option) => `${option.months} months: ${money(option.monthly_payment)}/mo`).join(" · ")} at {pricing.financing.apr_percent}% APR.</p>
          <p className="text-xs text-slate-500">{pricing.financing.disclaimer}</p>
        </section>
      ) : null}

      {estimate.acceptance ? (
        <section className="estimate-copy-block">
          <p className="estimate-section-label">Acceptance</p>
          <p>Accepted by {estimate.acceptance.name} on {new Date(estimate.acceptance.accepted_at).toLocaleDateString("en-CA")}{estimate.acceptance.tier_name ? ` — option ${estimate.acceptance.tier_name}` : ""}{estimate.acceptance.total != null ? ` — ${money(estimate.acceptance.total)}` : ""}.</p>
        </section>
      ) : null}

      {copy?.general_notes?.length || paymentTerms.length ? (
        <section className="estimate-standing-grid">
          {copy?.general_notes?.length ? <div><p className="estimate-section-label">General notes</p><ul className="estimate-bullets">{copy.general_notes.map((line) => <li key={line}>{line}</li>)}</ul></div> : null}
          {/* Chosen with the Terms of payment picker in the project details, so the CRM bills the same schedule. */}
          {paymentTerms.length ? <div><p className="estimate-section-label">Terms of payment</p>{paymentTerms.map((line) => <p key={line}>{line}</p>)}</div> : null}
        </section>
      ) : null}

      <section className="estimate-copy-grid">
        <div><p className="estimate-section-label">Notes</p><EditableArea value={estimate.notes} editable={editable} onChange={(value) => onChange({ notes: value })} placeholder="Optional project notes" /></div>
        <div><p className="estimate-section-label">Terms</p><EditableArea value={estimate.terms} editable={editable} onChange={(value) => onChange({ terms: value })} placeholder="Estimate terms" /></div>
      </section>

      {!estimate.acceptance ? (
        <section className="estimate-signatures">
          <div><p className="estimate-section-label">Client signature</p></div>
          <div><p className="estimate-section-label">Sales rep signature</p></div>
        </section>
      ) : null}

      <footer className="estimate-footer">
        <span>{company.name}</span>
        <span>{[company.phone, company.email].filter(Boolean).join(" · ")}</span>
        <span>{company.website || company.email.split("@")[1] || ""}</span>
      </footer>
    </article>
  );
}

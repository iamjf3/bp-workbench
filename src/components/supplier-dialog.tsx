"use client";

import { useState } from "react";
import { SOCIOECONOMIC, type Supplier } from "@/shared/contracts";
import { SOCIOECONOMIC_LABELS } from "@/domain/smallBusiness";
import { inputText, isoDay, strings, useSave, type Props } from "./dialog-parts";
import { useDataSources } from "./data-sources";
import { SlideGroup } from "./motion";
import { Badge, Dialog, Field, FormShell, Icon, formatDate, values } from "./ui";

/** A list of email addresses with a box for each. */
function EmailList({
  title,
  hint,
  value,
  onChange,
}: {
  title: string;
  hint: string;
  value: string[];
  onChange: (value: string[]) => void;
}) {
  return (
    <div className="field email-list" role="group" aria-label={title}>
      <span>
        <span className="field-title">{title}</span>
        <small>{hint}</small>
      </span>
      {value.map((email, index) => (
        <div className="email-row" key={index}>
          <input
            type="email"
            aria-label={`${title} ${index + 1}`}
            value={email}
            maxLength={254}
            placeholder="name@supplier.com"
            autoFocus={!email}
            onChange={(event) =>
              onChange(value.map((row, at) => (at === index ? event.target.value : row)))
            }
          />
          <button
            type="button"
            className="icon-button"
            aria-label={`Remove ${email || `${title} ${index + 1}`}`}
            onClick={() => onChange(value.filter((_, at) => at !== index))}
          >
            <Icon name="close" size={16} />
          </button>
        </div>
      ))}
      <button
        type="button"
        className="button secondary compact"
        disabled={value.length >= 10}
        onClick={() => onChange([...value, ""])}
      >
        <Icon name="plus" size={14} />
        {title === "CC" ? "Add a CC" : "Add an email"}
      </button>
    </div>
  );
}

/** Okay to quote, on hold, or not checked yet. */
export function QuoteStatus({ supplier }: { supplier: Supplier }) {
  return (
    <>
      <Badge
        tone={
          supplier.eligibility === "ELIGIBLE"
            ? "green"
            : supplier.eligibility === "ON_HOLD"
              ? "red"
              : "amber"
        }
      >
        {supplier.eligibility === "ELIGIBLE"
          ? "OK to quote"
          : supplier.eligibility === "ON_HOLD"
            ? "On hold"
            : "Not checked"}
      </Badge>
      {supplier.eligibility === "ON_HOLD" && supplier.holdReason ? (
        <span className="cell-sub">{supplier.holdReason}</span>
      ) : null}
    </>
  );
}
export const sizeLabel = (size: Supplier["businessSize"]) =>
  size === "SMALL" ? "Small" : size === "OTHER_THAN_SMALL" ? "Large" : "Not recorded";

export function SupplierDialog(props: Props) {
  const supplier = props.data.suppliers.find((row) => row.id === props.dialog.supplierId);
  const [page, setPage] = useState<"contacts" | "status">("contacts");
  if (!supplier)
    return (
      <Dialog title="Add a supplier" onClose={props.onClose}>
        <ContactForm {...props} />
      </Dialog>
    );
  return (
    <Dialog title={supplier.name} onClose={props.onClose}>
      <div className="dialog-tabs">
        <SlideGroup active={page} className="segmented">
          {(
            [
              ["contacts", "Contacts"],
              ["status", "Size & status"],
            ] as const
          ).map(([id, title]) => (
            <button
              key={id}
              type="button"
              aria-pressed={page === id}
              className={page === id ? "selected" : ""}
              onClick={() => setPage(id)}
            >
              {title}
            </button>
          ))}
        </SlideGroup>
      </div>
      {/* Both stay in place, so switching tabs keeps what was typed. */}
      <div hidden={page !== "contacts"}>
        <ContactForm {...props} supplier={supplier} />
      </div>
      <div hidden={page !== "status"}>
        {props.data.user.role === "MANAGER" ? (
          <StatusForm {...props} supplier={supplier} />
        ) : (
          <div className="modal-body">
            <StatusFacts supplier={supplier} />
          </div>
        )}
      </div>
    </Dialog>
  );
}

function ContactForm({ data, act, onClose, supplier }: Props & { supplier?: Supplier }) {
  const { busy, error, save } = useSave(act, onClose);
  const [extraEmails, setExtraEmails] = useState(supplier?.extraEmails ?? []);
  const [ccEmails, setCcEmails] = useState(supplier?.ccEmails ?? []);
  const codes = [...new Set(data.suppliers.flatMap((row) => row.commodityCodes))].sort();
  return (
    <FormShell
      busy={busy}
      error={error}
      label={supplier ? "Save" : "Add supplier"}
      note={supplier && data.user.role === "MANAGER" ? "Saves the contacts only." : ""}
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const input = values(event.currentTarget);
        void save(supplier ? "updateSupplierContact" : "createSupplier", {
          ...(supplier ? { supplierId: supplier.id } : { name: inputText(input.name) }),
          email: inputText(input.email),
          contactName: inputText(input.contactName),
          extraEmails: extraEmails.map((email) => email.trim()).filter(Boolean),
          ccEmails: ccEmails.map((email) => email.trim()).filter(Boolean),
          commodityCodes: strings(input.commodityCodes),
        });
      }}
    >
      <div className="form-grid">
        {!supplier ? (
          <div className="full-span">
            <Field label="Supplier name" hint="As it's written in the ERP, so its status is found.">
              <input name="name" required autoFocus maxLength={200} />
            </Field>
          </div>
        ) : null}
        <Field label="Contact name" optional>
          <input name="contactName" defaultValue={supplier?.contactName} maxLength={200} />
        </Field>
        <Field label="Email">
          <input
            name="email"
            type="email"
            defaultValue={supplier?.email}
            required
            maxLength={254}
          />
        </Field>
        <EmailList
          title="More emails"
          hint="Also on the To line"
          value={extraEmails}
          onChange={setExtraEmails}
        />
        <EmailList title="CC" hint="Copied on every RFQ" value={ccEmails} onChange={setCcEmails} />
        <div className="full-span">
          <Field label="Commodity codes they serve" optional hint="Separate with commas.">
            <input
              name="commodityCodes"
              defaultValue={supplier?.commodityCodes.join(", ")}
              maxLength={2000}
              placeholder={codes.slice(0, 3).join(", ")}
            />
          </Field>
        </div>
      </div>
    </FormShell>
  );
}

function StatusFacts({ supplier }: { supplier: Supplier }) {
  const source = useDataSources()?.suppliers;
  return (
    <>
      <dl className="quote-facts supplier-facts">
        <div>
          <dt>RFQs</dt>
          <dd>
            <QuoteStatus supplier={supplier} />
          </dd>
        </div>
        <div>
          <dt>Business size</dt>
          <dd>{sizeLabel(supplier.businessSize)}</dd>
        </div>
        <div>
          <dt>Small business status</dt>
          <dd>
            {supplier.socioeconomic.map((status) => SOCIOECONOMIC_LABELS[status]).join(", ") ||
              "None recorded"}
          </dd>
        </div>
      </dl>
      <p className="muted">
        {supplier.erpId
          ? `From the ${source?.label || "ERP"}, supplier ${supplier.erpId}${supplier.erpSyncedAt ? `, checked ${formatDate(supplier.erpSyncedAt)}` : ""}. Change it there.`
          : `Not found in the ${source?.label || "ERP"} under this name. A manager can fill it in here.`}
      </p>
    </>
  );
}

function StatusForm({ act, onClose, supplier }: Props & { supplier: Supplier }) {
  const { busy, error, save } = useSave(act, onClose);
  // What the form opened with, so an outdated form is refused instead of undoing a newer decision.
  const [opened] = useState({
    eligibility: supplier.eligibility,
    exclusionResult: supplier.exclusionResult,
    exclusionCheckedOn: supplier.exclusionCheckedOn,
  });
  const fromErp = Boolean(supplier.erpId);
  return (
    <FormShell
      busy={busy}
      error={error}
      label="Save"
      note="Saves the size and status only."
      onClose={onClose}
      onSubmit={(event) => {
        event.preventDefault();
        const input = values(event.currentTarget);
        const form = new FormData(event.currentTarget);
        void save("updateSupplier", {
          supplierId: supplier.id,
          expected: opened,
          commodityCodes: supplier.commodityCodes,
          strategy: input.strategy,
          eligibility: fromErp ? supplier.eligibility : input.eligibility,
          businessSize: fromErp ? supplier.businessSize : input.businessSize,
          socioeconomic: fromErp
            ? supplier.socioeconomic
            : form.getAll("socioeconomic").map(String),
          uei: inputText(input.uei),
          naics: inputText(input.naics),
          statusSource: fromErp ? supplier.statusSource : inputText(input.statusSource),
          statusVerifiedOn: fromErp
            ? supplier.statusVerifiedOn
            : inputText(input.statusVerifiedOn) || null,
          exclusionResult: input.exclusionResult || "NOT_CHECKED",
          exclusionCheckedOn: inputText(input.exclusionCheckedOn) || null,
          exclusionReference: inputText(input.exclusionReference),
          evidenceNote: inputText(input.evidenceNote),
        });
      }}
    >
      {fromErp ? (
        <StatusFacts supplier={supplier} />
      ) : (
        <fieldset className="supplier-status">
          <legend>Size and status</legend>
          <div className="form-grid">
            <Field label="RFQs">
              <select name="eligibility" defaultValue={supplier.eligibility}>
                <option value="NOT_VERIFIED">Not checked</option>
                <option value="ELIGIBLE">OK to quote</option>
                <option value="ON_HOLD">On hold</option>
              </select>
            </Field>
            <Field label="Business size">
              <select name="businessSize" defaultValue={supplier.businessSize}>
                <option value="UNKNOWN">Not recorded</option>
                <option value="SMALL">Small business</option>
                <option value="OTHER_THAN_SMALL">Other than small (large)</option>
              </select>
            </Field>
          </div>
          <div className="checkbox-grid" role="group" aria-label="Socioeconomic status">
            {SOCIOECONOMIC.map((status) => (
              <label key={status} className="checkbox-line">
                <input
                  type="checkbox"
                  name="socioeconomic"
                  value={status}
                  defaultChecked={supplier.socioeconomic.includes(status)}
                />
                {SOCIOECONOMIC_LABELS[status]}
              </label>
            ))}
          </div>
          <div className="form-grid">
            <Field label="Where the status comes from" optional>
              <input name="statusSource" defaultValue={supplier.statusSource} maxLength={500} />
            </Field>
            <Field label="Checked on" optional>
              <input
                name="statusVerifiedOn"
                type="date"
                defaultValue={supplier.statusVerifiedOn ?? ""}
                max={isoDay()}
              />
            </Field>
          </div>
        </fieldset>
      )}
      <div className="form-grid three-col">
        <Field label="Strategy">
          <select name="strategy" defaultValue={supplier.strategy}>
            <option value="GROW">Grow</option>
            <option value="MAINTAIN">Maintain</option>
            <option value="EXIT">Exit</option>
          </select>
        </Field>
        <Field label="NAICS code" optional>
          <input
            name="naics"
            defaultValue={supplier.naics}
            maxLength={6}
            inputMode="numeric"
            pattern="\d{6}"
            placeholder="6 digits"
          />
        </Field>
        <Field label="UEI" optional>
          <input
            name="uei"
            defaultValue={supplier.uei}
            maxLength={12}
            pattern="[A-Za-z0-9]{12}"
            autoComplete="off"
          />
        </Field>
      </div>
      <fieldset className="supplier-status">
        <legend>Exclusion check (SAM.gov)</legend>
        <div className="form-grid three-col">
          <Field label="Result">
            <select name="exclusionResult" defaultValue={supplier.exclusionResult}>
              <option value="NOT_CHECKED">Not checked</option>
              <option value="NO_EXCLUSIONS">No active exclusions</option>
              <option value="ACTIVE_EXCLUSION">Active exclusion found</option>
            </select>
          </Field>
          <Field label="Checked on" optional>
            <input
              name="exclusionCheckedOn"
              type="date"
              defaultValue={supplier.exclusionCheckedOn ?? ""}
              max={isoDay()}
            />
          </Field>
          <Field label="Where it's saved" optional>
            <input
              name="exclusionReference"
              defaultValue={supplier.exclusionReference}
              maxLength={500}
            />
          </Field>
        </div>
      </fieldset>
      <Field label="What was checked">
        <textarea
          name="evidenceNote"
          defaultValue={supplier.evidenceNote}
          rows={2}
          maxLength={2000}
          minLength={5}
          required
        />
      </Field>
    </FormShell>
  );
}

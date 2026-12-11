import { useState, type ReactNode } from 'react';
import { ECONOMY_OFFER_DURATION_UNITS, allowanceEntry, allowanceZeroIsUnlimited } from '@over18/shared';
import type { AdminRulesetVersion, EconomyConfigurationView } from '@over18/shared';
import ConfirmDialog from '../../../admin/ConfirmDialog';
import {
  NEW_REWARD_ROW,
  activeOf,
  draftOf,
  emptyRulesetForm,
  hasDurationTiers,
  newActionCostRow,
  rulesetDraftFromForm,
  rulesetFormFrom,
  serverMessages,
  unitOf,
  type ActionCostRow,
  type Catalogue,
  type OfferRow,
  type RewardRow,
  type RulesetForm,
} from '../../../admin/economyConfig';
import { adminEconomyApi } from '../../../lib/api';
import { Field, MessageList, Section, StateBadge, VersionHistory, buttonClass, inputClass, secondaryButtonClass } from './EconomyUi';

/**
 * Action costs, allowances, offers and rewards: four screens over ONE ruleset draft,
 * which the server saves whole. Whichever screen saves, all three are saved.
 * Actions, tiers, units, duration tiers and allowance keys come from the
 * server's catalogue.
 */

export type RulesetPart = 'action-costs' | 'allowances' | 'offers' | 'rewards';

const cell = 'w-full rounded-md border border-zinc-800 bg-zinc-950 px-2 py-1 text-sm text-zinc-100';

/**
 * ONE EDITOR, TWO READINGS.
 *
 * Reading the published configuration and editing a draft are the same four
 * screens, so they are the same four components rather than a parallel set --
 * a second set would be where the labels, the hints and the offers sentence
 * drift apart, and the drift would show up as an operator being told two
 * different things about one number.
 *
 * `readOnly` swaps only the leaf: the control becomes the value it was
 * holding, and every label and sentence around it is the markup that was
 * already there. `show` is given explicitly rather than derived, because what
 * a person should read is rarely the raw field -- a checkbox is "Yes", a blank
 * is "Not set".
 */
function Value({ on, show, children }: { on: boolean; show: ReactNode; children: ReactNode }) {
  if (!on) return <>{children}</>;
  return <span className="block py-1 text-sm text-zinc-200">{show}</span>;
}

/** A value nobody has set, said in words rather than left as an empty cell. */
const unset = <span className="text-zinc-600">Not set</span>;

const yesNo = (on: boolean) => (on ? 'Yes' : 'No');

export function ActionCostsEditor({
  rows,
  catalogue,
  onChange,
  readOnly = false,
}: {
  rows: ActionCostRow[];
  catalogue: Catalogue;
  onChange: (rows: ActionCostRow[]) => void;
  readOnly?: boolean;
}) {
  const update = (i: number, patch: Partial<ActionCostRow>) => onChange(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  return (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto">
        <table className="w-full min-w-[44rem] text-left text-sm">
          <thead className="text-xs text-zinc-500">
            <tr>
              <th className="py-1">Action</th>
              <th>Quality tier</th>
              <th>Unit</th>
              <th>Max duration (s)</th>
              <th>Credit cost</th>
              <th>Enabled</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i} data-testid="action-cost-row">
                <td className="py-1 pr-2">
                  <Value on={readOnly} show={<code className="font-mono text-zinc-200">{row.actionType}</code>}>
                  <select
                    aria-label={`Action ${i + 1}`}
                    value={row.actionType}
                    onChange={(e) =>
                      update(i, { actionType: e.target.value, maxDurationSeconds: hasDurationTiers(catalogue, e.target.value) ? row.maxDurationSeconds : '' })
                    }
                    className={cell}
                  >
                    {Object.keys(catalogue.actions).map((action) => (
                      <option key={action} value={action}>
                        {action}
                      </option>
                    ))}
                  </select>
                  </Value>
                </td>
                <td className="pr-2">
                  <Value on={readOnly} show={row.qualityTier}>
                  <select aria-label={`Quality tier ${i + 1}`} value={row.qualityTier} onChange={(e) => update(i, { qualityTier: e.target.value })} className={cell}>
                    {catalogue.qualityTiers.map((tier) => (
                      <option key={tier} value={tier}>
                        {tier}
                      </option>
                    ))}
                  </select>
                  </Value>
                </td>
                <td className="pr-2 text-xs text-zinc-400">{unitOf(catalogue, row.actionType) ?? '—'}</td>
                <td className="pr-2">
                  {hasDurationTiers(catalogue, row.actionType) ? (
                    <Value on={readOnly} show={row.maxDurationSeconds || unset}>
                      <input aria-label={`Max duration ${i + 1}`} inputMode="numeric" value={row.maxDurationSeconds} onChange={(e) => update(i, { maxDurationSeconds: e.target.value })} className={cell} />
                    </Value>
                  ) : (
                    <span className="text-xs text-zinc-600">no duration tiers</span>
                  )}
                </td>
                <td className="pr-2">
                  <Value on={readOnly} show={row.creditCost || unset}>
                    <input aria-label={`Credit cost ${i + 1}`} inputMode="numeric" value={row.creditCost} onChange={(e) => update(i, { creditCost: e.target.value })} className={cell} />
                  </Value>
                </td>
                <td className="pr-2">
                  <Value on={readOnly} show={yesNo(row.enabled)}>
                    <input aria-label={`Enabled ${i + 1}`} type="checkbox" checked={row.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} />
                  </Value>
                </td>
                <td>
                  {!readOnly && (
                    <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="text-xs text-zinc-400 hover:text-red-300">
                      Remove
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {rows.length === 0 && <p className="text-sm text-zinc-500">{readOnly ? 'This ruleset prices no action.' : 'No action cost yet.'}</p>}
      {!readOnly && (
        <button type="button" onClick={() => onChange([...rows, newActionCostRow(catalogue)])} className={`${secondaryButtonClass} self-start`}>
          Add action cost
        </button>
      )}
      <p className="text-xs text-zinc-500">A free action is disabled, never priced at 0 -- the server refuses a zero cost.</p>
    </div>
  );
}

/**
 * ALLOWANCES.
 *
 * Each one is named in words, with its key underneath in the type the Action
 * costs table uses, so somebody reading a ruleset can find the same thing in
 * both places without translating a column name in their head.
 *
 * WHICH ALLOWANCES EXIST IS STILL THE SERVER'S TO SAY: the keys come from the
 * catalogue, through the form. Only the label and the sentence come from
 * shared, and they are presentation -- the console holds no vocabulary of its
 * own, which is what `economy.test.ts` checks.
 *
 * ── UNLIMITED IS A CHOICE, NOT A ZERO ───────────────────────────────────────
 *
 * Where the catalogue says an allowance reads 0 as "no limit", the screen
 * offers that as a tickbox. The stored value is unchanged -- it is still a 0 --
 * but typing one meant knowing a convention that is the exact opposite of what
 * the digit looks like, and a 0 in a field called "Maximum characters per
 * account" reads as "none allowed" to everyone who has not been told.
 *
 * Blank is a THIRD state and is not the same promise: it means the ruleset
 * does not set the allowance, which these particular ones also read as no
 * limit. The sentence under the field says which of the three is in force,
 * because a cap that silently is not there is the one failure that costs
 * money.
 */
export function AllowancesEditor({
  allowances,
  onChange,
  readOnly = false,
}: {
  allowances: Record<string, string>;
  onChange: (allowances: Record<string, string>) => void;
  readOnly?: boolean;
}) {
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {Object.entries(allowances).map(([key, value]) => {
        const entry = allowanceEntry(key);
        const unlimitable = allowanceZeroIsUnlimited(key);
        const unlimited = unlimitable && value.trim() === '0';
        return (
          <div key={key} className="rounded-lg border border-zinc-800 bg-zinc-950/40 p-3">
            <Field label={entry.label} hint={entry.describes}>
              <Value on={readOnly} show={unlimited ? 'Unlimited' : value.trim() === '' ? unset : value}>
                <div className="mt-1 flex flex-col gap-2">
                  <input
                    aria-label={entry.label}
                    inputMode="numeric"
                    value={unlimited ? '' : value}
                    disabled={unlimited}
                    placeholder={unlimited ? 'Unlimited' : ''}
                    onChange={(ev) => onChange({ ...allowances, [key]: ev.target.value })}
                    className={`w-full rounded-md border border-zinc-800 bg-zinc-950 px-3 py-2 font-mono text-sm text-zinc-100 disabled:opacity-40`}
                  />
                  {unlimitable && (
                    <label className="flex items-center gap-2 text-xs text-zinc-300">
                      <input
                        type="checkbox"
                        aria-label={`${entry.label}: unlimited`}
                        checked={unlimited}
                        /* Ticking stores the 0 the server already reads as no
                           limit; clearing it empties the field rather than
                           leaving a 0 behind that would still mean unlimited. */
                        onChange={(ev) => onChange({ ...allowances, [key]: ev.target.checked ? '0' : '' })}
                      />
                      Unlimited
                    </label>
                  )}
                </div>
              </Value>
            </Field>
            <p className="mt-2 text-xs text-zinc-500">
              <code className="font-mono text-zinc-600">{key}</code> ·{' '}
              {unlimited
                ? 'No limit is applied.'
                : value.trim() === ''
                  ? unlimitable
                    ? 'Not set — no limit is applied.'
                    : 'Not set. Publishing needs every required allowance.'
                  : `In force: ${value.trim()}.`}
            </p>
          </div>
        );
      })}
    </div>
  );
}

/**
 * OFFERS & PROMOTIONS.
 *
 * One card per catalogue offer, switched off until an operator says otherwise.
 * There is no "add an offer" button on purpose: an offer has to be built into
 * the product before it can be configured, so the catalogue decides which
 * exist and this screen decides their terms.
 *
 * ── THE SENTENCE UNDER EACH CARD ────────────────────────────────────────────
 *
 * Every field here changes what a customer is promised, and the promise is
 * kept for a day after it is made. So each card says in words what it will
 * grant, and says plainly that changing it will not reach anybody who already
 * has one -- which is the single most surprising thing about this screen.
 */
export function OffersEditor({
  rows,
  catalogue,
  onChange,
  readOnly = false,
}: {
  rows: OfferRow[];
  catalogue: Catalogue;
  onChange: (rows: OfferRow[]) => void;
  readOnly?: boolean;
}) {
  const update = (i: number, patch: Partial<OfferRow>) =>
    onChange(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)));

  if (rows.length === 0) {
    return <p className="text-sm text-zinc-500">No offers are built into the product yet.</p>;
  }

  return (
    <div className="flex flex-col gap-4">
      {rows.map((row, i) => {
        const entry = (catalogue.offers as Record<string, { label: string; describes: string; grants: string } | undefined>)[row.offerKey];
        const priced = row.creditCost.trim() !== '' && Number(row.creditCost) > 0;
        return (
          <div
            key={row.offerKey}
            data-testid="offer-row"
            className="flex flex-col gap-3 rounded-lg border border-zinc-800 bg-zinc-950/40 p-4"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-sm font-semibold text-zinc-100">{entry?.label ?? row.offerKey}</p>
                <p className="mt-0.5 text-xs text-zinc-500">{entry?.describes ?? ''}</p>
              </div>
              {readOnly ? (
                <span
                  className={`shrink-0 rounded border px-1.5 py-0.5 text-[11px] uppercase tracking-wide ${
                    row.enabled ? 'border-emerald-800 text-emerald-300' : 'border-zinc-700 text-zinc-500'
                  }`}
                >
                  {row.enabled ? 'Running' : 'Off'}
                </span>
              ) : (
                <label className="flex shrink-0 items-center gap-2 text-sm text-zinc-300">
                  <input
                    type="checkbox"
                    aria-label={`${row.offerKey} enabled`}
                    checked={row.enabled}
                    onChange={(e) => update(i, { enabled: e.target.checked })}
                  />
                  Enabled
                </label>
              )}
            </div>

            {row.enabled && (
              <>
                <div className="grid gap-3 sm:grid-cols-2">
                  <Field label="Availability" hint="From the moment a character is finished.">
                    <Value on={readOnly} show={`${row.durationValue || '—'} ${row.durationValue === '1' ? row.durationUnit.replace(/s$/, '') : row.durationUnit}`}>
                    <div className="flex gap-2">
                      <input
                        inputMode="numeric"
                        aria-label={`${row.offerKey} availability`}
                        value={row.durationValue}
                        onChange={(e) => update(i, { durationValue: e.target.value })}
                        className={`${inputClass} font-mono`}
                      />
                      <select
                        aria-label={`${row.offerKey} availability unit`}
                        value={row.durationUnit}
                        onChange={(e) => update(i, { durationUnit: e.target.value as OfferRow['durationUnit'] })}
                        className={inputClass}
                      >
                        {ECONOMY_OFFER_DURATION_UNITS.map((unit) => (
                          <option key={unit} value={unit}>
                            {unit}
                          </option>
                        ))}
                      </select>
                    </div>
                    </Value>
                  </Field>
                  <Field label="Photos per character" hint="How many the offer covers.">
                    <Value on={readOnly} show={row.photoCount || unset}>
                      <input
                        inputMode="numeric"
                        aria-label={`${row.offerKey} photos per character`}
                        value={row.photoCount}
                        onChange={(e) => update(i, { photoCount: e.target.value })}
                        className={`${inputClass} font-mono`}
                      />
                    </Value>
                  </Field>
                  <Field
                    label="Price per photo (Credits)"
                    hint="0 is free. Unlike an action cost, zero is a price here."
                  >
                    <Value on={readOnly} show={priced ? `${row.creditCost} Credits` : row.creditCost.trim() === '' ? unset : 'Free'}>
                      <input
                        inputMode="numeric"
                        aria-label={`${row.offerKey} price per photo`}
                        value={row.creditCost}
                        onChange={(e) => update(i, { creditCost: e.target.value })}
                        className={`${inputClass} font-mono`}
                      />
                    </Value>
                  </Field>
                  <Field label="Customer eligibility" hint="Read once, when the character is made.">
                    <Value
                      on={readOnly}
                      show={row.eligibility === 'all' ? 'All customers' : row.eligibility === 'premium' ? 'Premium only' : 'Free only'}
                    >
                      <select
                        aria-label={`${row.offerKey} eligibility`}
                        value={row.eligibility}
                        onChange={(e) => update(i, { eligibility: e.target.value })}
                        className={inputClass}
                      >
                        {catalogue.offerEligibilities.map((who) => (
                          <option key={who} value={who}>
                            {who === 'all' ? 'All customers' : who === 'premium' ? 'Premium only' : 'Free only'}
                          </option>
                        ))}
                      </select>
                    </Value>
                  </Field>
                </div>

                <p className="text-xs text-zinc-500">
                  {/* What it will actually grant, in words, so nobody has to
                      assemble four fields in their head. */}
                  Each new character gets{' '}
                  <span className="text-zinc-300">
                    {row.photoCount || '—'} {row.photoCount === '1' ? 'photo' : 'photos'}
                  </span>{' '}
                  at{' '}
                  <span className="text-zinc-300">{priced ? `${row.creditCost} Credits` : 'no charge'}</span>, for{' '}
                  <span className="text-zinc-300">
                    {row.durationValue || '—'}{' '}
                    {/* "1 days" reads as a bug to the person who has to trust this screen. */}
                    {row.durationValue === '1' ? row.durationUnit.replace(/s$/, '') : row.durationUnit}
                  </span>{' '}
                  after she is finished
                  {row.eligibility === 'all' ? '' : row.eligibility === 'premium' ? ', for Premium customers only' : ', for free customers only'}
                  .{readOnly ? ' An offer already granted keeps the terms it was granted on.' : ' Changing any of this affects characters made from now on — never an offer somebody already has.'}
                  {/* The action key as CODE, the way the Action costs editor
                      spells it, so the two screens name the same thing the
                      same way and an operator can go and find it. */}
                  {entry ? (
                    <>
                      {' '}Afterwards they pay the <code className="font-mono text-zinc-300">{entry.grants}</code> action cost.
                    </>
                  ) : null}
                </p>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}

export function RewardsEditor({
  rows,
  onChange,
  readOnly = false,
}: {
  rows: RewardRow[];
  onChange: (rows: RewardRow[]) => void;
  readOnly?: boolean;
}) {
  const update = (i: number, patch: Partial<RewardRow>) => onChange(rows.map((row, j) => (j === i ? { ...row, ...patch } : row)));
  return (
    <div className="flex flex-col gap-3">
      <table className="w-full text-left text-sm">
        <thead className="text-xs text-zinc-500">
          <tr>
            <th className="py-1">Reward key</th>
            <th>Credits</th>
            <th>Per-user cap</th>
            <th>Enabled</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i} data-testid="reward-row">
              <td className="py-1 pr-2">
                <Value on={readOnly} show={<code className="font-mono text-zinc-200">{row.rewardKey}</code>}>
                  <input aria-label={`Reward key ${i + 1}`} value={row.rewardKey} onChange={(e) => update(i, { rewardKey: e.target.value })} className={`${cell} font-mono`} />
                </Value>
              </td>
              <td className="pr-2">
                <Value on={readOnly} show={row.credits || unset}>
                  <input aria-label={`Reward Credits ${i + 1}`} inputMode="numeric" value={row.credits} onChange={(e) => update(i, { credits: e.target.value })} className={cell} />
                </Value>
              </td>
              <td className="pr-2">
                <Value on={readOnly} show={row.perUserCap.trim() === '' ? 'Once per user' : row.perUserCap}>
                  <input aria-label={`Per-user cap ${i + 1}`} inputMode="numeric" placeholder="once" value={row.perUserCap} onChange={(e) => update(i, { perUserCap: e.target.value })} className={cell} />
                </Value>
              </td>
              <td className="pr-2">
                <Value on={readOnly} show={yesNo(row.enabled)}>
                  <input aria-label={`Reward enabled ${i + 1}`} type="checkbox" checked={row.enabled} onChange={(e) => update(i, { enabled: e.target.checked })} />
                </Value>
              </td>
              <td>
                {!readOnly && (
                  <button type="button" onClick={() => onChange(rows.filter((_, j) => j !== i))} className="text-xs text-zinc-400 hover:text-red-300">
                    Remove
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      {rows.length === 0 && <p className="text-sm text-zinc-500">{readOnly ? 'This ruleset grants no reward.' : 'No reward yet.'}</p>}
      {!readOnly && (
        <button type="button" onClick={() => onChange([...rows, { ...NEW_REWARD_ROW }])} className={`${secondaryButtonClass} self-start`}>
          Add reward
        </button>
      )}
      <p className="text-xs text-zinc-500">A blank per-user cap means once per user.</p>
    </div>
  );
}

const rulesetColumns: Array<{ label: string; value: (v: AdminRulesetVersion) => string }> = [
  { label: 'Action costs', value: (v) => String(v.actionCosts.length) },
  { label: 'Allowances', value: (v) => String(Object.keys(v.allowances).length) },
  { label: 'Offers', value: (v) => String(v.offers.filter((o) => o.enabled).length) },
  { label: 'Rewards', value: (v) => String(v.rewards.length) },
];

/**
 * The ruleset workspace. Rendered with a key naming the server's draft, so a
 * save, discard or publish that changes the draft starts it afresh -- while
 * moving between the three parts keeps unsaved edits.
 */
export default function RulesetScreen({
  config,
  part,
  reload,
  onNotice,
}: {
  config: EconomyConfigurationView;
  part: RulesetPart;
  reload: () => Promise<void>;
  /** Kept by the parent: a save remounts this screen, and the notice must outlive it. */
  onNotice: (messages: string[]) => void;
}) {
  const draft = draftOf(config.rulesets);
  const active = activeOf(config.rulesets);
  const [form, setForm] = useState<RulesetForm | null>(() => (draft ? rulesetFormFrom(draft, config.catalogue) : null));
  /*
   * WHAT IS LIVE, READABLE WITHOUT TOUCHING IT.
   *
   * The published ruleset goes through the same `rulesetFormFrom` the editor
   * uses, so reading it needs no second shape and no second code path -- the
   * part components below are handed a form either way, and only `readOnly`
   * differs. Starting a draft from here is then `setForm(published)`: what was
   * on the screen is what is now being edited.
   */
  const published = active ? rulesetFormFrom(active, config.catalogue) : null;
  const showing = form ?? published;
  const reading = form === null;
  const [dirty, setDirty] = useState(false);
  const [note, setNote] = useState('');
  const [messages, setMessages] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const edit = (next: RulesetForm) => {
    /*
     * Reading cannot become editing by accident. The read-only parts render no
     * control that could call this, but `showing` is the PUBLISHED form when
     * there is no draft, so a handler that slipped through would quietly turn
     * what somebody was reading into an unsaved draft of the live ruleset.
     */
    if (reading) return;
    setForm(next);
    setDirty(true);
  };

  const save = async () => {
    if (!form) return;
    const parsed = rulesetDraftFromForm(form, config.catalogue);
    if (!parsed.ok) return setMessages(parsed.errors);
    setBusy(true);
    setMessages([]);
    try {
      await adminEconomyApi.saveRulesetDraft({ ...parsed.body, reason: note.trim() || null });
      onNotice(['Ruleset draft saved -- action costs, allowances, offers and rewards together. It goes live only when published.']);
      await reload();
    } catch (error) {
      setMessages(serverMessages(error));
    } finally {
      setBusy(false);
    }
  };

  const discard = async () => {
    setBusy(true);
    try {
      await adminEconomyApi.discardRulesetDraft();
      setConfirming(false);
      onNotice(['Ruleset draft discarded.']);
      await reload();
    } catch (error) {
      setConfirming(false);
      setMessages(serverMessages(error));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-4">
      <Section title="Ruleset versions">
        <VersionHistory versions={config.rulesets} columns={rulesetColumns} />
      </Section>

      {!showing ? (
        /*
         * Nothing live and nothing drafted: a fresh environment. There is no
         * configuration to read, so the only thing this screen can offer is
         * somewhere to start.
         */
        <Section title="Not configured yet">
          <p className="text-sm text-zinc-400">
            Nothing has been published. Action costs, allowances, offers and rewards change together, in one draft.
          </p>
          <div className="mt-3">
            <button type="button" onClick={() => setForm(emptyRulesetForm(config.catalogue))} className={secondaryButtonClass}>
              Start an empty draft
            </button>
          </div>
        </Section>
      ) : (
        <Section
          title={reading ? `Published ruleset v${active!.version}` : draft ? `Ruleset draft v${draft.version}` : 'New ruleset draft'}
          actions={
            reading ? (
              <div className="flex items-center gap-2">
                <StateBadge state="active" />
                <button type="button" onClick={() => setForm(published!)} className={secondaryButtonClass}>
                  Edit — start a draft
                </button>
              </div>
            ) : undefined
          }
        >
          <div className="flex flex-col gap-4">
            {reading && (
              <p className="text-sm text-zinc-400">
                This is what is live on the site now. Editing it starts a draft; nothing a draft holds reaches a customer until it
                is published.
              </p>
            )}
            {part === 'action-costs' && (
              <ActionCostsEditor rows={showing.actionCosts} catalogue={config.catalogue} readOnly={reading} onChange={(actionCosts) => edit({ ...showing, actionCosts })} />
            )}
            {part === 'allowances' && <AllowancesEditor allowances={showing.allowances} readOnly={reading} onChange={(allowances) => edit({ ...showing, allowances })} />}
            {part === 'offers' && <OffersEditor rows={showing.offers} catalogue={config.catalogue} readOnly={reading} onChange={(offers) => edit({ ...showing, offers })} />}
            {part === 'rewards' && <RewardsEditor rows={showing.rewards} readOnly={reading} onChange={(rewards) => edit({ ...showing, rewards })} />}
            {!reading && (
              <>
                <Field label="Note for the audit log (optional)">
                  <input value={note} onChange={(e) => setNote(e.target.value)} className={inputClass} />
                </Field>
                <MessageList messages={messages} />
                <div className="flex flex-wrap items-center gap-2">
                  <button type="button" disabled={busy} onClick={() => void save()} className={buttonClass}>
                    {busy ? 'Saving…' : 'Save ruleset draft'}
                  </button>
                  {draft && (
                    <button type="button" disabled={busy} onClick={() => setConfirming(true)} className={secondaryButtonClass}>
                      Discard draft
                    </button>
                  )}
                  <span className="text-xs text-zinc-500">
                    Saves action costs, allowances, offers and rewards together{dirty ? ' -- you have unsaved changes' : ''}.
                  </span>
                </div>
              </>
            )}
          </div>
        </Section>
      )}
      <ConfirmDialog
        open={confirming}
        title="Discard the ruleset draft?"
        body="Its action costs, allowances, offers and rewards are deleted together. Nothing that is live or scheduled changes."
        confirmLabel="Discard draft"
        cancelLabel="Keep draft"
        onConfirm={() => void discard()}
        onCancel={() => setConfirming(false)}
        busy={busy}
        tone="danger"
      />
    </div>
  );
}

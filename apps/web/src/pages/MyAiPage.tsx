import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import {
  serverClockFrom,
  type MyAiCompanion,
  type MyAiDraft,
  type ServerClock,
} from '@over18/shared';
import { ApiRequestError, myAiApi } from '../lib/api';
import { MyAiRequestKeys } from '../lib/myAiRequestKey';
import { MyAiSignInRequired } from '../lib/myAiDraft';
import { useAuth } from '../auth/AuthContext';
import CreateFlow from '../components/my-ai/CreateFlow';
import CompanionTile from '../components/my-ai/CompanionTile';
import PageContainer from '../components/PageContainer';
import PageHeader from '../components/PageHeader';
import { MyAiIcon } from '../components/icons';

/**
 * My AI — where a user builds and keeps their own companion.
 *
 * ── WHAT THE ROUTE SHOWS ────────────────────────────────────────────────────
 *
 * Nothing created yet  -> the five-step flow, immediately. A first visit should
 *                         be the thing itself, not a poster advertising it.
 * One or more created  -> the companions they own, with a way to make another.
 *
 * ── SIGNED OUT ──────────────────────────────────────────────────────────────
 *
 * The flow is still shown and still playable. Making choices costs nothing and
 * reveals nothing, and a visitor who has designed someone has a far better
 * reason to register than one who was bounced to a login screen by a tab. The
 * server is the boundary, not this page: creating her needs a session and says
 * so at the moment it matters.
 *
 * ── WAITING ─────────────────────────────────────────────────────────────────
 *
 * Creation returns at once with `generating`; the drawing takes the provider
 * the better part of a minute. So the page polls, and it STOPS polling — on
 * success, on failure, on unmount, and after a bounded number of attempts.
 * An unbounded poll against a stuck job is a tab that heats a phone until it
 * is closed.
 */

/** Poll every 3s for up to 3 minutes — comfortably longer than a good run. */
const POLL_INTERVAL_MS = 3_000;
const POLL_MAX_ATTEMPTS = 60;

/**
 * Is anything about this companion still being made?
 *
 * Her character and her photograph finish about a minute apart, so this asks
 * about BOTH: `status` leaves 'generating' when she is drawn, and
 * `portraitStatus` leaves 'pending' only when her picture has settled one way
 * or the other. Module scope, so the polling effect is not closing over a
 * function rebuilt on every render.
 */
const outstanding = (c: MyAiCompanion) =>
  c.status === 'generating' || c.portraitStatus === 'pending';

export default function MyAiPage() {
  const { user } = useAuth();
  const [companions, setCompanions] = useState<MyAiCompanion[] | null>(null);
  const [creatingAnother, setCreatingAnother] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /**
   * The offset between this device's clock and the server's.
   *
   * Every free-photo countdown is rendered through this, so two phones on one
   * account show the same remaining time however far their own clocks have
   * drifted. Zero until the first response arrives, which is simply "trust
   * this device" — the behaviour before any of this existed.
   */
  const [clock, setClock] = useState<ServerClock>({ skewMs: 0 });

  /** Set on unmount so a poll in flight cannot update a dead component. */
  const live = useRef(true);
  /** See MyAiCompanionPage's. Holds this attempt's key across a failure. */
  const requestKeys = useRef(new MyAiRequestKeys());
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;
    myAiApi
      .list()
      .then((res) => {
        if (cancelled) return;
        setCompanions(res.companions);
        if (res.serverTime) setClock(serverClockFrom(res.serverTime));
      })
      .catch((err) => {
        if (cancelled) return;
        /*
         * ONLY WARN SOMEONE WHO MIGHT HAVE LOST SIGHT OF SOMETHING.
         *
         * "We could not load your companions" reads as *something has happened
         * to my things*. For most people landing here that is a false alarm
         * about a problem they cannot act on:
         *
         *   401 — signed out, so they own nothing to load.
         *   404 — the endpoint is not deployed in this environment at all.
         *         Nothing is wrong with THEIR data; the feature is half-built.
         *
         * Both of those lead to the same place as having no companions — the
         * flow — so they are shown the flow and nothing else. The warning is
         * kept for the one case it actually describes: a signed-in user whose
         * list genuinely failed to load, who may well have companions that are
         * not on screen and deserves to know why.
         */
        const status = err instanceof ApiRequestError ? err.status : 0;
        if (user && status !== 401 && status !== 404) {
          setNotice('We could not load your companions just now.');
        }
        setCompanions([]);
      });
    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  /**
   * Keep the list fresh while anything on it is still being made.
   *
   * ── NOBODY WAITS ON A BLANK SCREEN ──────────────────────────────────────
   *
   * Creating a companion takes the provider two jobs — she is drawn, then
   * she is photographed — and there is no way to collapse them: the
   * photograph is generated FROM her, so she has to exist first. What CAN go
   * is the waiting. She joins the list the moment the request is accepted,
   * with the clock running on her own card, and the user is free to scroll,
   * open her, or leave entirely. A progress screen that owns the whole
   * display is the thing that made a minute feel like five.
   *
   * ── WHY THIS WATCHES THE PICTURE AND NOT HER ────────────────────────────
   *
   * `status` reaches 'ready' as soon as she is drawn, roughly a minute before
   * her photograph lands. Polling on `status` alone would therefore stop at
   * the earlier of the two and her picture would never appear without a
   * reload — so the condition is the PHOTOGRAPH's progress, which 'pending'
   * covers for both waits at once.
   *
   * This is also why 'pending' and 'failed' had to be told apart: a lost
   * photograph that still read as "coming" would poll until the tab closed.
   *
   * It stops: when nothing is outstanding, on unmount, and after a bounded
   * number of attempts. An unbounded poll against a stuck job is a tab that
   * heats a phone until it is closed.
   */
  const waiting = companions?.some(outstanding) ?? false;

  useEffect(() => {
    if (!waiting) return;

    let attempts = 0;
    let timer = 0;
    const tick = async () => {
      if (!live.current) return;
      attempts += 1;
      try {
        const { companions: next, serverTime } = await myAiApi.list();
        if (serverTime) setClock(serverClockFrom(serverTime));
        if (!live.current) return;
        setCompanions(next);
        if (!next.some(outstanding)) return;
      } catch {
        // A blip between polls is not a failure; the attempt cap ends it.
      }
      if (attempts < POLL_MAX_ATTEMPTS && live.current) {
        timer = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting]);

  const submit = async (draft: MyAiDraft) => {
    /*
     * One key for this attempt at making her, kept across a failure so that
     * "try again" replays rather than building (and charging for) a second
     * companion. Retired once the server has accepted her.
     */
    const requestKey = requestKeys.current.take('create');
    try {
      const { companion } = await myAiApi.create(draft, requestKey);
      requestKeys.current.retire('create');
      // Straight onto the list, at the top, already counting. No handover
      // screen and nothing to dismiss.
      setCompanions((prev) => [companion, ...(prev ?? [])]);
      setCreatingAnother(false);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        throw new MyAiSignInRequired();
      }
      throw err;
    }
  };

  /* ---------------------------------------------------------------- *
   * Still loading the list — render nothing rather than flashing the
   * wizard at someone who already has companions.
   * ---------------------------------------------------------------- */
  if (companions === null) {
    return <div className="py-16 text-center text-sm text-zinc-500">Loading…</div>;
  }

  /* ---------------------------------------------------------------- *
   * Nothing yet (or making another) — the flow itself
   * ---------------------------------------------------------------- */
  if (companions.length === 0 || creatingAnother) {
    return (
      <section className="flex flex-col gap-4">
        {notice && (
          <p className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-400">
            {notice}
          </p>
        )}
        {creatingAnother && (
          <button
            type="button"
            onClick={() => setCreatingAnother(false)}
            className="self-start text-xs font-medium text-zinc-400 transition-colors hover:text-zinc-200"
          >
            ← My companions
          </button>
        )}
        <CreateFlow onSubmit={submit} />
      </section>
    );
  }

  /* ---------------------------------------------------------------- *
   * Her, and any others
   *
   * ── THE SAME GRID AS FAVOURITES ──────────────────────────────────
   *
   * These two screens hold the same kind of thing -- characters that
   * are mine -- and used to present it in two different shapes: a 3:4
   * grid you take in at a glance, and a stack of full-bleed cards you
   * scrolled one companion at a time. The stack showed the pictures
   * beautifully and showed you almost nothing else; with five
   * companions the fifth was four screens down.
   *
   * Create New sits at the TOP RIGHT, beside the heading rather than
   * above the grid: it is the one action on this screen, it should not
   * move when somebody makes their second companion, and a full-width
   * button between the title and the tiles pushed the companions
   * themselves below the fold.
   * ---------------------------------------------------------------- */
  return (
    <PageContainer>
      <div className="flex items-start justify-between gap-3">
        <PageHeader
          eyebrow="My AI"
          title="Your companions"
          subtitle="Only you can see these."
        />
        <button
          type="button"
          onClick={() => setCreatingAnother(true)}
          className="flex shrink-0 items-center gap-1.5 rounded-xl bg-rose-600 px-3.5 py-2 text-sm font-semibold text-white transition-colors hover:bg-rose-500"
        >
          <MyAiIcon className="h-4 w-4" />
          Create New
        </button>
      </div>

      {notice && (
        <p className="rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-2 text-xs text-zinc-400">
          {notice}
        </p>
      )}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {companions.map((companion) => (
          <CompanionTile key={companion.id} companion={companion} clock={clock} />
        ))}
      </div>

      <Link to="/characters" className="text-center text-sm text-zinc-400 transition-colors hover:text-zinc-200">
        Browse everyone else
      </Link>
    </PageContainer>
  );
}

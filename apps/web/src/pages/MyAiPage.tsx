import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  serverClockFrom,
  type MyAiCompanion,
  type MyAiDraft,
  type ServerClock,
} from '@over18/shared';
import { ApiRequestError, myAiApi } from '../lib/api';
import { MyAiRequestKeys } from '../lib/myAiRequestKey';
import { absoluteMediaUrl } from '../lib/media';
import { MyAiSignInRequired } from '../lib/myAiDraft';
import { useCustomerEconomy } from '../lib/customerEconomy.adapter';
import {
  PHOTO_ALREADY_IN_FLIGHT,
  stillSettling,
  subscribeRenderWatch,
  watchRender,
  watchedRender,
  type MyAiPhotoAttempt,
} from '../lib/myAiRender';
import { useAuth } from '../auth/AuthContext';
import CreateFlow from '../components/my-ai/CreateFlow';
import CompanionTile from '../components/my-ai/CompanionTile';
import CreatingPortrait from '../components/my-ai/CreatingPortrait';
import IntroOfferPopup from '../components/my-ai/IntroOfferPopup';
import { rememberDressPromptDismissed } from '../components/my-ai/DressHerPrompt';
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
 * HOW LONG SHE HAS THE SCREEN TO HERSELF before the invitation opens.
 *
 * The invitation says "<name> is ready!" -- which means nothing at all to
 * somebody who has not yet seen her. It used to open the instant the wait
 * ended, over the grid, so the first sight of the companion they had just
 * spent a minute making was a sheet covering her up. On a phone the sheet is
 * nearly the whole screen, so she was not visible at all.
 *
 * So the reveal comes first and the invitation follows it onto the same
 * screen, with her behind it rather than a grid of everybody else.
 */
const REVEAL_MS = 1_600;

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

/**
 * IS THERE STILL ANYTHING IN THIS LIST WORTH ASKING AGAIN FOR?
 *
 * ── ONE PREDICATE, BECAUSE TWO NEARLY-IDENTICAL ONES DEADLOCK ──────────────
 *
 * The screen and the poll have to agree about what "still waiting" means. For
 * a while they did not: the screen waited for the provider SAVE, and the poll
 * stopped at `outstanding`, which ends one beat earlier when her PORTRAIT
 * lands. The poll would stop, `waiting` was already true so the effect never
 * re-ran, and the handover sat on a screen whose data could no longer change.
 * Measured on staging: frozen at 2m53s against a companion the database had
 * finished with. Only the skip got anybody out.
 *
 * So both read this. `outstanding` covers everybody on the list; the second
 * half covers the one this visit just made, who is waiting on a save that no
 * status field of hers reports directly.
 */
const unsettled = (list: MyAiCompanion[], justMade: string | null) => {
  if (list.some(outstanding)) return true;
  if (justMade === null) return false;
  const her = list.find((c) => c.id === justMade);
  return (
    her !== undefined &&
    stillSettling({ portraitStatus: her.portraitStatus, canAddPhotos: her.canAddPhotos })
  );
};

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
  /**
   * THE COMPANION THIS VISIT JUST MADE, until her arrival has been marked.
   *
   * Her id, not the record the create call answered with. That record is
   * already a second old and the two things this screen waits for are both
   * minted after it -- her photograph, and the welcome offer, which is
   * granted on the provider SAVE rather than at row insert. Reading her out
   * of the polled list keeps the handover looking at the live version of her.
   *
   * Null at every other moment, so an ordinary visit pays nothing for this.
   */
  const [justMade, setJustMade] = useState<string | null>(null);
  /**
   * HAS SHE BEEN SEEN LONG ENOUGH TO BE INVITED OVER?
   *
   * False for `REVEAL_MS` after she lands, and reset whenever the handover
   * is not open, so leaving and coming back never finds a sheet already up.
   */
  const [invited, setInvited] = useState(false);
  /** A request for her first wardrobe photograph is in flight. */
  const [starting, setStarting] = useState(false);
  /** Checked before anything is sent: `starting` is one render too late. */
  const creating = useRef(false);
  /**
   * A PROVIDER RENDER IS ALREADY RUNNING FOR THIS ACCOUNT.
   *
   * The server refuses a second one across the whole account, so the offer's
   * button has to know before it spends rather than discover it in a 409.
   * Subscribed rather than read once: the slot can be taken or released by
   * another screen while this one is open.
   */
  const [renderRunning, setRenderRunning] = useState(() => watchedRender() !== null);
  useEffect(() => subscribeRenderWatch(() => setRenderRunning(watchedRender() !== null)), []);
  const [economy] = useCustomerEconomy();
  const balance =
    economy.status === 'ready' && economy.overview.commercial.wallet.available
      ? economy.overview.commercial.wallet.value.spendable
      : null;

  const navigate = useNavigate();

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
  const her = justMade === null ? null : (companions?.find((c) => c.id === justMade) ?? null);

  /**
   * IS THE HANDOVER STILL WAITING ON SOMETHING?
   *
   * Not `outstanding`, which stops at her photograph. She can be PHOTOGRAPHED
   * only once the provider has saved her -- a dozen-odd seconds after her
   * picture is downloaded -- and the welcome offer is granted by that same
   * save. Ending the wait at the picture would open the invitation on an
   * offer that had not been granted yet, behind a button certain to fail.
   * That window is exactly what `stillSettling` exists to cover, and it is
   * shared with her own page so the two cannot disagree about when she is
   * ready to be dressed.
   */
  const handingOver =
    her !== null &&
    stillSettling({ portraitStatus: her.portraitStatus, canAddPhotos: her.canAddPhotos });

  const waiting = (companions?.some(outstanding) ?? false) || handingOver;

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
        /*
         * Against the FRESH list and the same rule the screen uses. Stopping
         * on `outstanding` alone is what froze the handover: see `unsettled`.
         */
        if (!unsettled(next, justMade)) return;
      } catch {
        // A blip between polls is not a failure; the attempt cap ends it.
      }
      if (attempts < POLL_MAX_ATTEMPTS && live.current) {
        timer = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [waiting, justMade]);

  /*
   * Her moment. Keyed on her id as well as the wait, so the beat restarts
   * for a second companion rather than being skipped because the last one
   * had already used it up.
   */
  const herId = her?.id ?? null;
  useEffect(() => {
    if (herId === null || handingOver) {
      setInvited(false);
      return;
    }
    const timer = window.setTimeout(() => setInvited(true), REVEAL_MS);
    return () => window.clearTimeout(timer);
  }, [herId, handingOver]);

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
      /*
       * SHE JOINS THE LIST, AND THE SCREEN STAYS WITH HER.
       *
       * On the list immediately, so nothing can lose her: a reload, a tapped
       * tab or a skipped handover all find her where she belongs. But the
       * screen does not drop onto the grid behind her. Her first minute as a
       * shimmering rectangle among finished companions reads as a broken
       * tile, not as hers being made -- so the wait gets its own screen, and
       * hands over to the invitation once there is something to invite them
       * to.
       */
      setCompanions((prev) => [companion, ...(prev ?? [])]);
      setCreatingAnother(false);
      setJustMade(companion.id);
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        throw new MyAiSignInRequired();
      }
      throw err;
    }
  };

  /**
   * Her first wardrobe photograph, commissioned from the invitation.
   *
   * ── WHY THIS SCREEN STARTS IT AND THEN SAYS NOTHING MORE ───────────────
   *
   * It hands the render to the shell's watcher and never announces one
   * itself. That is deliberate. `RenderWatcher` stands down only on routes
   * ABOUT HER (`/my-ai/<id>`); this route is not one, so it stays armed here
   * and will announce the photograph. If this screen announced it too, a
   * customer who stayed on the grid would get two notices for one
   * photograph, stacked at the same fixed position. That bug has been fixed
   * once already, and the way it stays fixed is the invariant the gallery
   * tests pin: exactly one screen announces a given render. Here it is the
   * watcher's, and this screen does not compete for it.
   */
  const createOfferPhoto = async (
    companionId: string,
    name: string,
    outfit: string,
  ): Promise<MyAiPhotoAttempt> => {
    if (creating.current) return PHOTO_ALREADY_IN_FLIGHT;
    creating.current = true;
    setStarting(true);
    try {
      /*
       * One key per intention, as wherever a render is commissioned: the
       * server pays a provider against it, so a reply lost on the way back
       * must not become a second photograph when somebody presses again.
       */
      const intent = `photo:${companionId}`;
      const requestKey = requestKeys.current.take(intent);
      const { photo } = await myAiApi.createPhoto(
        companionId,
        { style: 'glam', outfit },
        requestKey,
      );
      requestKeys.current.retire(intent);
      watchRender({ companionId, name, photoId: photo.id });
      /*
       * The invitation has been taken, so it stops inviting -- here and on
       * her own page, which reads the same record. Someone who has dressed
       * her once knows the wardrobe is there.
       */
      rememberDressPromptDismissed(companionId);
      setJustMade(null);
      /*
       * AND ONLY NOW, HER PAGE.
       *
       * Accepting has to leave something visible behind, and the grid cannot
       * show it: a tile knows about her PORTRAIT, not about a wardrobe
       * photograph being made, and the companion record carries no status for
       * one. Closing the sheet onto the grid would look exactly like closing
       * it onto nothing for the minute the render takes.
       *
       * Her page is where that photograph is going to live, and it already
       * draws it developing in the gallery. The order matters: the row is
       * committed before we move, so her page's load() finds the photograph
       * 'generating' and keeps the watch rather than releasing a slot it
       * cannot see. From here she is the single owner, as she is for every
       * other render started on her own screens.
       *
       * ONLY ON SUCCESS. A refusal returns below without moving anybody: the
       * sheet stays open and says why, where it will be read, instead of
       * sending somebody to a gallery with no new photograph in it and no
       * explanation of why they were not charged.
       */
      navigate(`/my-ai/${companionId}`);
      return { ok: true };
    } catch (err) {
      const needsCredits = err instanceof ApiRequestError && err.code === 'insufficient_credits';
      const message =
        err instanceof ApiRequestError
          ? err.message
          : 'We could not start that photo. Please try again.';
      /*
       * Returned rather than thrown, and NOT put in this page's notice: the
       * sheet is over the top of it and shows the reason where it will be
       * read. Nothing was charged, and the offer is untouched.
       */
      return { ok: false, message, needsCredits };
    } finally {
      creating.current = false;
      setStarting(false);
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
   * She is being made — the wait, on a screen of its own
   *
   * The minute she takes belongs to her. It is the same animation her
   * tile and her page already use, at the size the moment deserves,
   * rather than a placeholder in a grid of finished companions.
   *
   * SKIPPING IS ALWAYS AVAILABLE. A screen with no way off it becomes a
   * trap the moment a provider job stalls, and the poll behind this one
   * is bounded — it gives up after three minutes. She is already on the
   * list by now, so leaving loses nothing at all.
   * ---------------------------------------------------------------- */
  if (her !== null) {
    const ready = !handingOver;
    const portrait = absoluteMediaUrl(her.imageUrl);
    return (
      <PageContainer>
        <div className="mx-auto flex w-full max-w-sm flex-col gap-4">
          <PageHeader
            eyebrow="My AI"
            title={ready ? `${her.name} is ready` : `Making ${her.name}`}
            subtitle={
              ready
                ? 'Here she is.'
                : "This takes about a minute. Stay here and we'll show you what's next."
            }
          />
          <div className="relative aspect-[3/4] overflow-hidden rounded-2xl border border-zinc-800">
            {!ready ? (
              <CreatingPortrait
                label={her.status === 'ready' ? 'Her photo is developing' : 'Creating…'}
              />
            ) : portrait !== undefined ? (
              /*
               * THE REVEAL, in the very frame that was holding the spinner a
               * second ago -- so she develops into the place her picture was
               * always going to be, rather than one screen replacing another.
               *
               * The full-size source, not `tileSrc`: this is a hero frame and
               * the tile copy is a tenth of the pixels.
               */
              <img
                src={portrait}
                alt={her.name}
                className="h-full w-full object-cover object-top"
              />
            ) : (
              /* Saved, but her picture never arrived. Say so plainly. */
              <div className="flex h-full w-full items-center justify-center bg-zinc-900 px-3 text-center text-xs text-zinc-500">
                No photo yet
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => setJustMade(null)}
            className="self-center text-xs font-medium text-zinc-500 transition-colors hover:text-zinc-300"
          >
            {ready ? 'Go to my companions' : 'Skip to my companions'}
          </button>
        </div>

        {/*
          THE INVITATION, OVER HER.

          Gated on `invited` as well as `ready`, so she has had the screen to
          herself for a beat first. A sheet announcing "<name> is ready!"
          while covering the only picture of her is announcing something
          nobody has been shown -- which is exactly how this read before the
          reveal existed, and on a phone the sheet is nearly the whole screen.
        */}
        {ready && invited && (
          <IntroOfferPopup
            companion={her}
            /* The sheet runs its own second-by-second clock: see its header. */
            clock={clock}
            /* So the sheet can price the button rather than discover it. */
            balance={balance}
            /*
             * Her portrait has settled by the time this opens, so the only
             * thing left to collide with is a render started elsewhere on
             * this account — which the server refuses rather than queues.
             */
            renderInProgress={renderRunning}
            busy={starting}
            onPick={(outfit) => createOfferPhoto(her.id, her.name, outfit)}
            onDismiss={() => {
              /* Closing costs nothing: the offer lives on her record. */
              rememberDressPromptDismissed(her.id);
              setJustMade(null);
            }}
          />
        )}
      </PageContainer>
    );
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

import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  msUntil,
  serverClockFrom,
  type MyAiCompanion,
  type MyAiPhoto,
  type ServerClock,
} from '@over18/shared';
import { ApiRequestError, myAiApi } from '../lib/api';
import { MyAiRequestKeys } from '../lib/myAiRequestKey';
import { absoluteMediaUrl, type CharacterMediaItem } from '../lib/media';
import {
  PHOTO_ALREADY_IN_FLIGHT,
  landedPhoto,
  stillSettling,
  stopWatchingRender,
  watchRender,
  watchedRender,
  type MyAiPhotoAttempt,
} from '../lib/myAiRender';
import { useCustomerEconomy } from '../lib/customerEconomy.adapter';
import CreatingPortrait from '../components/my-ai/CreatingPortrait';
import CreditsPill from '../components/CreditsPill';
import ProfileHero from '../components/profile/ProfileHero';
import ProfileIdentity from '../components/profile/ProfileIdentity';
import ProfileActions from '../components/profile/ProfileActions';
import CompanionTabs, { type CompanionTab } from '../components/my-ai/CompanionTabs';
import {
  rememberDressPromptDismissed,
  wasDressPromptDismissed,
} from '../components/my-ai/DressHerPrompt';
import IntroOfferPopup from '../components/my-ai/IntroOfferPopup';
import OutfitPicker from '../components/my-ai/OutfitPicker';
import PhotoGrid, { galleryOrder } from '../components/my-ai/PhotoGrid';
import PhotoReadyToast from '../components/my-ai/PhotoReadyToast';
import PhotoViewer from '../components/my-ai/PhotoViewer';
import PhotoComposer from '../components/my-ai/PhotoComposer';

/**
 * One companion, full screen, with everything that exists of her.
 *
 * ── WHY SHE HAS A PAGE AT ALL ───────────────────────────────────────────────
 *
 * My AI lists companions, one card each. Her photographs live here, because a
 * single feed mixing every picture of everybody buries a companion with one
 * portrait behind a companion with nine — and the actions that matter
 * (another photo, delete) are about HER, not about the list.
 *
 * ── POLLING STOPS ───────────────────────────────────────────────────────────
 *
 * A photograph takes the provider a minute or so. The page polls while any
 * one of them is unfinished, and stops: on completion, on failure, on
 * unmount, and after a bounded number of attempts. An unbounded poll against
 * a stuck job is a tab that heats a phone until it is closed.
 */

const POLL_INTERVAL_MS = 3_000;
const POLL_MAX_ATTEMPTS = 100;

export default function MyAiCompanionPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();

  const [companion, setCompanion] = useState<MyAiCompanion | null>(null);
  const [photos, setPhotos] = useState<MyAiPhoto[] | null>(null);
  const [missing, setMissing] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  /*
   * Short of Credits is not the same kind of refusal as the others. Nothing is
   * broken and retrying will not help -- the one useful thing is a way to the
   * Credits store, so the notice carries a link instead of a dead end.
   */
  const [noticeNeedsCredits, setNoticeNeedsCredits] = useState(false);
  /*
   * ── ARRIVED FROM THE "CREATE FREE PHOTO" COUNTDOWN ────────────────────────
   *
   * The My AI card links here with `?dress=free` rather than firing a render
   * from the list. The free photo is the one that turns somebody into a
   * returning customer and there is exactly one of it, so it is spent on an
   * outfit they picked — this just opens the picker for them.
   *
   * Read once, on mount. Leaving it reactive would reopen the composer every
   * time the component re-rendered with the parameter still in the URL,
   * including straight after someone closed it.
   */
  const [search] = useSearchParams();
  /**
   * Which half of the bar is showing: her gallery, or the wardrobe.
   *
   * Gallery by default -- arriving at her page, what you want is to see her.
   * `?dress=free` opens on + Add instead, which is the My AI tile's free-photo
   * countdown handing somebody straight to the thing it was counting down to.
   */
  const [tab, setTab] = useState<CompanionTab>(() =>
    search.get('dress') === 'free' ? 'add' : 'gallery',
  );
  const [starting, setStarting] = useState(false);
  /**
   * Whether to invite the user to dress her.
   *
   * Seeded from `localStorage` so a companion already dealt with does not ask
   * again on every visit, and read once on mount rather than on every render.
   */
  const [dressPrompt, setDressPrompt] = useState(() => !wasDressPromptDismissed(id));
  const [deletingPhoto, setDeletingPhoto] = useState<string | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  /** Which photograph the full-screen viewer is on, or null when it is shut. */
  const [viewing, setViewing] = useState<number | null>(null);
  /** The photograph that just landed, for the toast. */
  const [arrived, setArrived] = useState<MyAiPhoto | null>(null);
  /** Her own description, rather than an outfit: kept as a second path. */
  const [describing, setDescribing] = useState(false);
  const [settingProfile, setSettingProfile] = useState(false);
  /*
   * THE SERVER'S CLOCK, not this device's. Her offer expires against the
   * database, so a phone an hour fast must not show the offer gone an hour
   * early -- nor keep offering it an hour late.
   */
  const [clock, setClock] = useState<ServerClock | null>(null);
  /** Re-rendered once a second, only while there is a countdown to move. */
  const [, setTick] = useState(0);
  const [economy] = useCustomerEconomy();
  const balance =
    economy.status === 'ready' && economy.overview.commercial.wallet.available
      ? economy.overview.commercial.wallet.value.spendable
      : null;

  /**
   * A REQUEST FOR A PHOTOGRAPH IS IN FLIGHT.
   *
   * A ref, not `starting`, because state is one render behind: two taps inside
   * a single frame both read `starting === false` and both send. This is the
   * tap that spends money, so the brake has to be synchronous.
   *
   * It is not the only one -- the server refuses a second render per account
   * with 409 `already_generating`, and does it BEFORE charging anything -- but
   * a request that was never sent cannot be the one that wins a race.
   */
  const creating = useRef(false);

  /** Set on unmount so a poll in flight cannot update a dead component. */
  const live = useRef(true);
  /*
   * Survives re-renders, so the key minted for a failed attempt is still
   * there when the customer taps again. A ref and not state: nothing on
   * screen depends on it, and a render per keystroke would be waste.
   */
  const requestKeys = useRef(new MyAiRequestKeys());
  /**
   * How many times this page has polled for THIS companion.
   *
   * A ref, and that is the whole point. It used to be a plain `let` inside the
   * effect, and the effect depends on `photos` -- which every poll replaces
   * with a fresh array. So each reload re-ran the effect, the counter went
   * back to nought, and `POLL_MAX_ATTEMPTS` could never be reached: the
   * five-minute bound documented below did not exist. A companion whose
   * provider save had failed polled every three seconds for as long as her
   * page stayed open.
   */
  const polls = useRef(0);
  useEffect(() => {
    polls.current = 0;
  }, [id]);
  useEffect(() => {
    live.current = true;
    return () => {
      live.current = false;
    };
  }, []);

  /*
   * One timer for the whole page, and only while her offer is actually
   * counting. A second-by-second re-render of a screen with nothing to count
   * is a battery cost nobody asked for.
   */
  const offerEndsAt = companion?.offer?.expiresAt ?? null;
  useEffect(() => {
    if (!offerEndsAt || !clock) return;
    if (msUntil(offerEndsAt, clock) <= 0) return;
    const t = window.setInterval(() => setTick((n) => n + 1), 1_000);
    return () => window.clearInterval(t);
  }, [offerEndsAt, clock]);

  const load = useCallback(async () => {
    const [her, gallery] = await Promise.all([myAiApi.get(id), myAiApi.photos(id)]);
    /*
     * THIS GUARD IS LOAD-BEARING FOR THE SLOT BELOW, not just for setState.
     *
     * A poll can resolve after the customer has walked to the chat. By then
     * the shell's watcher owns the announcement, and a dead page that went on
     * to release the slot would take it away from the only thing still
     * watching -- the photograph would land in the silence this was built to
     * end. So nothing after this line runs for a page that is gone.
     */
    if (!live.current) return;
    setCompanion(her.companion);
    if (her.serverTime) setClock(serverClockFrom(her.serverTime));
    /*
     * A PHOTOGRAPH THAT HAS JUST LANDED, announced once. Compared against what
     * was on screen a moment ago rather than against a timestamp: the poll is
     * the only thing that can turn 'generating' into 'ready', so this is the
     * one place it can be noticed without guessing.
     */
    setPhotos((before) => {
      const landed = landedPhoto(before, gallery.photos);
      if (landed) setArrived(landed);
      return gallery.photos;
    });

    /*
     * ── WHILE THIS PAGE IS OPEN, THIS PAGE IS THE NOTIFIER ──────────────────
     *
     * The shell's watcher exists for the customer who took us at our word and
     * went to talk to her. It must not also announce a photograph that has
     * just appeared in the grid they are looking at -- so once the render it
     * was holding has settled HERE, the slot is released and nothing is
     * announced twice. Released on failure too: her page shows that in place.
     */
    const watching = watchedRender();
    if (watching !== null && watching.companionId === id) {
      const mine = gallery.photos.find((p) => p.id === watching.photoId);
      if (mine === undefined || mine.status !== 'generating') stopWatchingRender(id);
    }
  }, [id]);

  useEffect(() => {
    load().catch((err) => {
      if (!live.current) return;
      if (err instanceof ApiRequestError && (err.status === 404 || err.status === 401)) {
        setMissing(true);
      } else {
        setNoticeNeedsCredits(false);
        setNotice('We could not load her just now.');
      }
    });
  }, [load]);

  /**
   * Poll while anything is still being made, and stop when nothing is.
   *
   * HER OWN PORTRAIT IS ONE OF THOSE THINGS. She is reachable about a minute
   * before her opening photograph arrives, so this page is often open while
   * that render is still running — and her portrait is not a row in `photos`,
   * it lands on her own record. So the poll reloads BOTH her and her gallery,
   * and watches `portraitStatus` as well as the photographs.
   */
  useEffect(() => {
    /*
     * `canAddPhotos` IS A THIRD THING, and leaving it out stalled the sheet.
     *
     * Her portrait is downloaded first and `portrait_status` goes `ready`
     * there. The id that lets her be photographed is minted afterwards, by the
     * provider save. So there is a window -- about twenty seconds -- where she
     * is `ready`, no photograph is generating, and she still cannot be given
     * one. Both of the old conditions are false in that window, so no poll was
     * ever scheduled, and the one thing still due to change never arrived.
     *
     * The offer sheet reads exactly that field to decide whether its button
     * works. A customer who waited on the sheet rather than reloading watched
     * "Finishing her off..." sit there against a live offer, for ever.
     *
     * Polling while she cannot be photographed closes it. When the provider
     * save FAILS the field stays false for good -- that is deliberate and
     * documented in `my-ai-service` -- so this would poll on. It cannot run
     * away: `POLL_MAX_ATTEMPTS` ends it after five minutes, the same bound
     * every other stuck job here gets.
     */
    const stillGoing = stillSettling({
      portraitStatus: companion?.portraitStatus,
      canAddPhotos: companion?.canAddPhotos,
      photoStatuses: photos?.map((p) => p.status),
    });
    if (!stillGoing) return;

    let timer = 0;
    const tick = async () => {
      if (!live.current) return;
      polls.current += 1;
      try {
        // `load` refreshes her and her photographs together; reloading only
        // the gallery would leave her portrait stuck on screen for ever.
        await load();
      } catch {
        // A blip between polls is not a failure; the attempt cap ends it.
      }
      if (polls.current < POLL_MAX_ATTEMPTS && live.current) {
        timer = window.setTimeout(tick, POLL_INTERVAL_MS);
      }
    };
    if (polls.current >= POLL_MAX_ATTEMPTS) return;
    timer = window.setTimeout(tick, POLL_INTERVAL_MS);
    return () => window.clearTimeout(timer);
  }, [load, companion?.portraitStatus, companion?.canAddPhotos, photos]);

  /**
   * Ask for a photograph of her, from whichever surface asked.
   *
   * ── IT ANSWERS, RATHER THAN ONLY SETTING A NOTICE ─────────────────────────
   *
   * The wardrobe and the composer are IN the page, so the page's own notice is
   * where a refusal belongs. The invitation sheet is over the top of it behind
   * a backdrop, where that notice cannot be read — so the outcome is returned
   * as well, and the sheet shows it where the customer is actually looking.
   *
   * ── A FAILED RENDER COSTS NOTHING ─────────────────────────────────────────
   *
   * Nothing is settled here, and deliberately so. The server reserves Credits
   * at acceptance and captures them only when the photograph arrives, and a
   * promotional photograph that fails goes back on her remaining count without
   * moving the expiry — so the offer reappears with the time it had left
   * rather than with a fresh day. See `my-ai-charging.ts`. The browser's job
   * is to not start a render twice, which is what `creating` is for.
   */
  const createPhoto = async (input: {
    prompt?: string;
    style: string;
    outfit?: string;
  }): Promise<MyAiPhotoAttempt> => {
    if (creating.current) return PHOTO_ALREADY_IN_FLIGHT;
    creating.current = true;
    setStarting(true);
    setNotice(null);
    setNoticeNeedsCredits(false);
    /*
     * -- ONE KEY PER INTENTION, AND A WATCHER FOR WHERE SHE LANDS ----------
     *
     * The key: the server pays a provider per render, so it deduplicates on
     * this one. Send it twice and the second answer is the photograph the
     * first attempt commissioned. It therefore has to survive a RETRY of this
     * attempt, which is what the key store is for -- a response lost on the
     * way back must not become a second photograph when the customer presses
     * again. Retired on success, so a new tap after one has landed gets a new
     * key and a new photograph: refusing a second photograph is not
     * idempotency, it is a broken product.
     *
     * The watcher: from here the render outlives this screen. It is handed to
     * the shell by id, so the customer who goes off to chat -- which is
     * exactly what the offer popup invited them to do -- is still told when
     * it lands. Her page releases that slot again as soon as it sees the
     * render settle, so only one of the two ever announces it.
     */
    const intent = `photo:${id}`;
    const requestKey = requestKeys.current.take(intent);
    try {
      const { photo } = await myAiApi.createPhoto(id, input, requestKey);
      requestKeys.current.retire(intent);
      watchRender({ companionId: id, name: companion?.name ?? '', photoId: photo.id });
      // Re-read rather than splicing the new one in: the gallery's order is
      // the server's, and guessing it here is how the two drift apart.
      await load();
      // Back to the gallery, where the new photograph is: staying on the
      // wardrobe would hide the thing they just made.
      setTab('gallery');
      /*
       * The invitation has been taken, so it stops inviting — and it stays
       * gone on the next visit, not just this one. Someone who has dressed
       * her once knows the wardrobe is there. This is also what closes the
       * sheet: the render is running, and the sheet's job is done.
       */
      setDressPrompt(false);
      rememberDressPromptDismissed(id);
      return { ok: true };
    } catch (err) {
      const needsCredits = err instanceof ApiRequestError && err.code === 'insufficient_credits';
      const message =
        err instanceof ApiRequestError
          ? err.message
          : 'We could not start that photo. Please try again.';
      setNoticeNeedsCredits(needsCredits);
      setNotice(message);
      return { ok: false, message, needsCredits };
    } finally {
      creating.current = false;
      setStarting(false);
    }
  };

  const chooseProfile = async (photo: MyAiPhoto) => {
    setSettingProfile(true);
    setNotice(null);
    setNoticeNeedsCredits(false);
    try {
      /* The reference photograph IS the original, which is `null` here. */
      const { companion: updated } = await myAiApi.setProfilePhoto(
        id,
        photo.isReference === true ? null : photo.id,
      );
      setCompanion(updated);
    } catch (err) {
      setNotice(
        err instanceof ApiRequestError ? err.message : 'We could not set that as her profile photo.',
      );
    } finally {
      setSettingProfile(false);
    }
  };

  const removePhoto = async (photo: MyAiPhoto) => {
    setDeletingPhoto(photo.id);
    setNotice(null);
    setNoticeNeedsCredits(false);
    try {
      await myAiApi.removePhoto(id, photo.id);
      setPhotos((prev) => (prev ?? []).filter((p) => p.id !== photo.id));
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 404) {
        setPhotos((prev) => (prev ?? []).filter((p) => p.id !== photo.id));
      } else {
        setNotice('We could not delete that photo. Please try again.');
      }
    } finally {
      setDeletingPhoto(null);
    }
  };

  const removeCompanion = async () => {
    try {
      await myAiApi.remove(id);
      navigate('/my-ai', { replace: true });
    } catch {
      setNotice('We could not delete her. Please try again.');
      setConfirmingDelete(false);
    }
  };

  if (missing) {
    return (
      <section className="flex flex-col items-center gap-4 py-16 text-center">
        <p className="text-sm text-zinc-400">She is not here.</p>
        <Link
          to="/my-ai"
          className="rounded-xl bg-rose-600 px-5 py-2.5 text-sm font-semibold text-white"
        >
          Back to My AI
        </Link>
      </section>
    );
  }

  if (!companion || !photos) {
    return <div className="py-16 text-center text-sm text-zinc-500">Loading…</div>;
  }

  /*
   * HER OPENING PHOTOGRAPH COUNTS AS BUSY, and it is why this is not just a
   * look at `photos`.
   *
   * She becomes reachable the moment she is drawn — about a minute before her
   * first picture lands — so this page is now routinely open while that render
   * is still running. Her opening portrait is not a row in `photos` (it lands
   * on her own record), so without `portraitStatus` the button would look
   * available, and pressing it would either be refused with "she is not ready
   * for new photos yet" or start a second provider render alongside the first.
   */
  const portraitPending = companion.portraitStatus === 'pending';
  /*
   * ONE RENDER AT A TIME, and the screen says so rather than letting somebody
   * press a button the server will refuse. Her opening portrait counts: it is
   * a provider render on her own record, not a row in `photos`, so without it
   * the wardrobe would look open during the minute she is being drawn.
   */
  const busy = portraitPending || photos.some((p) => p.status === 'generating');

  /*
   * How long is left on her offer, by the SERVER's clock.
   *
   * `null` means there is nothing to count -- she has no offer, or the clock
   * has not arrived yet. Not zero: zero would read as "just expired" and
   * remove a CTA that may still be good.
   */
  const msLeft = companion.offer && clock ? msUntil(companion.offer.expiresAt, clock) : null;

  /* One order, shared by the grid and the viewer, so an index means one thing. */
  const ordered = galleryOrder(photos);

  /*
   * HER HERO IS HER PROFILE PHOTOGRAPH -- one picture, as a character's page
   * shows one clip. The rest are in the Gallery below, laid out to be
   * browsed, which is the same division the catalogue profile makes.
   */
  const profileSrc = companion.imageUrl ? absoluteMediaUrl(companion.imageUrl) : undefined;
  const heroItems: CharacterMediaItem[] = profileSrc
    ? [{ id: `${companion.id}-profile`, media: { kind: 'image', src: profileSrc }, premium: false }]
    : [];

  /*
   * Which photograph the hero is showing, as an index into the gallery, so
   * tapping it opens the viewer on THAT one rather than on whatever happens
   * to be first. Falls back to the start when she has no chosen profile
   * photograph and no original -- an empty gallery never opens the viewer.
   */
  const heroIndex = Math.max(
    0,
    ordered.findIndex((p) =>
      companion.profilePhotoId ? p.id === companion.profilePhotoId : p.isReference === true,
    ),
  );

  return (
    /*
      THE CHARACTER PROFILE LAYOUT, FOR A CHARACTER THEY MADE.
      ── WHAT IS THE SAME ──────────────────────────────────────────────────
      The full-bleed hero, the identity overlay, the actions row, the pill tab
      bar, and on a desktop the two-column split with the media column sticky.
      Someone who has learned a character's page has learned this one.

      ── WHAT IS DIFFERENT, AND WHY ────────────────────────────────────────
      No About tab. About is the story an operator wrote about a catalogue
      character; the person reading this page CHOSE every attribute of hers
      two screens ago, so the tab would be their own form read back to them.
      The slot holds + Add instead, which is the thing they actually came for.

      No Call, because there is no call route for a companion, and no Premium,
      because she is already theirs. See `ProfileActions`.
    */
    <div className="flex flex-col pb-10 lg:grid lg:grid-cols-[minmax(0,5fr)_minmax(0,6fr)] lg:items-start lg:gap-10 lg:pb-16 lg:pt-8">
      <div className="lg:sticky lg:top-24">
        <ProfileHero
          items={heroItems}
          name={companion.name}
          age={companion.age}
          avatarPoster={profileSrc}
          /* Not VIP: the fact worth carrying about her is that she is theirs alone. */
          badge="private"
          /*
           * Every photograph of her is a 9:16 full-length render, and this
           * frame is 4/5. The centre anchor takes the surplus half off the
           * top, which is her head -- the same defect the grid's `object-top`
           * exists to prevent. Anchor it high and the loss is her feet.
           */
          imageFocal="upper"
          placeholder={
            portraitPending ? (
              <CreatingPortrait
                label={companion.status === 'ready' ? 'Her photo is developing' : 'Creating…'}
              />
            ) : (
              <div className="flex h-full w-full flex-col items-center justify-center gap-1 px-6 text-center">
                <span className="text-sm text-zinc-400">No photo of her yet</span>
                <span className="text-xs text-zinc-600">Add one below</span>
              </div>
            )
          }
          onBack={() => navigate('/my-ai')}
          onOpen={() => ordered.length > 0 && setViewing(heroIndex)}
          topRight={<CreditsPill />}
        />
      </div>

      <div className="flex flex-col gap-4 px-4 pt-4 lg:gap-5 lg:px-0 lg:pt-0">
        {/* Desktop only: on a phone her identity overlays the media. */}
        <ProfileIdentity
          name={companion.name}
          age={companion.age}
          avatarPoster={profileSrc}
          badge="private"
        />

        {notice && (
          <p
            role="alert"
            className="rounded-lg border border-rose-900 bg-rose-950/40 px-3 py-2 text-sm text-rose-200"
          >
            {notice}
            {noticeNeedsCredits && (
              <>
                {' '}
                <Link to="/credits" className="font-semibold text-rose-100 underline underline-offset-2">
                  Get Credits
                </Link>
              </>
            )}
          </p>
        )}

        <ProfileActions onChat={() => navigate(`/my-ai/${id}/chat`)} />

        {portraitPending && (
          <div className="flex items-center gap-3 rounded-xl border border-zinc-800 bg-zinc-900/40 p-3">
            <div className="relative h-20 w-15 shrink-0 overflow-hidden rounded-lg">
              <CreatingPortrait />
            </div>
            <div>
              <p className="text-sm font-semibold text-zinc-200">{companion.name} is being drawn</p>
              <p className="text-xs text-zinc-500">
                Her first photo lands in about a minute. You can start chatting now.
              </p>
            </div>
          </div>
        )}

        {/*
          * THE INVITATION TO DRESS HER, which is what replaced the automatic
          * bikini photograph creation used to pay for. Shown only while she has
          * no photographs of her own: once she has one, the wardrobe has been
          * found and + Add is the way back to it.
          */}
        {dressPrompt && tab === 'gallery' && photos.filter((p) => !p.isReference).length === 0 && (
          <IntroOfferPopup
            companion={companion}
            /* The sheet runs its own second-by-second clock: see its header. */
            clock={clock}
            /* So the sheet can price the button rather than discover it. */
            balance={balance}
            /*
             * Her opening portrait is usually still being drawn when this
             * opens, and it is a provider render that is not a row in her
             * gallery. The sheet renders on the spot now, so it has to know.
             */
            renderInProgress={busy}
            busy={starting}
            /*
             * STRAIGHT INTO THE RENDER, which is the point of the sheet.
             *
             * It used to open the wardrobe with the outfit preselected, on the
             * grounds that one tap with no confirmation is how somebody ends up
             * with a photograph they did not choose. The sheet answers that
             * objection itself now: the outfit is visibly selected and the
             * price is on the button before it is pressed, so a second screen
             * asking the same question only stands between somebody and the
             * thing we just told them was one tap away.
             *
             * `createPhoto` closes the sheet on acceptance (it clears the
             * invitation), leaves it open with the reason on refusal, and hands
             * the running render to the shell's watcher.
             */
            onPick={(outfit) => createPhoto({ style: 'glam', outfit })}
            onDismiss={() => {
              /* Closing costs nothing: the offer lives on her record. */
              setDressPrompt(false);
              rememberDressPromptDismissed(id);
            }}
          />
        )}

        <CompanionTabs active={tab} onChange={setTab} photoCount={ordered.length} />

        {tab === 'add' ? (
          busy ? (
            <p className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-8 text-center text-sm text-zinc-500">
              {portraitPending
                ? `${companion.name} is still being made. Her first photo lands in about a minute.`
                : 'A photo is being made. You can add another as soon as it lands.'}
            </p>
          ) : describing ? (
            <PhotoComposer
              name={companion.name}
              busy={starting}
              onCancel={() => {
                setDescribing(false);
                setTab('gallery');
              }}
              onCreate={createPhoto}
            />
          ) : (
            <div className="flex flex-col gap-2">
              <OutfitPicker
                companion={companion}
                balance={balance}
                msLeft={msLeft}
                busy={starting}
                onCancel={() => setTab('gallery')}
                onCreate={(outfit) => createPhoto({ style: 'glam', outfit })}
              />
              {/*
                * THE BOX STAYS. The wardrobe is the fast path, not a replacement
                * for asking in your own words -- taking that away would be a
                * smaller feature wearing this one's name.
                */}
              <button
                type="button"
                onClick={() => setDescribing(true)}
                className="text-center text-xs text-zinc-500 underline underline-offset-2 hover:text-zinc-300"
              >
                or describe your own
              </button>
            </div>
          )
        ) : ordered.length === 0 && !portraitPending ? (
          <p className="rounded-xl border border-zinc-800 bg-zinc-900/40 px-4 py-8 text-center text-sm text-zinc-500">
            No photos yet. Tap <span className="font-semibold text-zinc-300">+ Add</span> to make her
            first one.
          </p>
        ) : (
          <PhotoGrid
            photos={ordered}
            name={companion.name}
            profilePhotoId={companion.profilePhotoId ?? null}
            onOpen={setViewing}
          />
        )}

        <div className="mt-4 border-t border-zinc-800 pt-4">
          {confirmingDelete ? (
            <div className="flex flex-col gap-2 rounded-xl border border-rose-900 bg-rose-950/30 p-4 text-center">
              <p className="text-sm font-semibold text-zinc-100">Delete {companion.name}?</p>
              <p className="text-xs text-zinc-400">
                She and all {photos.length} of her photos go. This cannot be undone.
              </p>
              <div className="mt-1 flex gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmingDelete(false)}
                  className="flex-1 rounded-lg border border-zinc-700 px-3 py-2 text-xs font-semibold text-zinc-200"
                >
                  Keep her
                </button>
                <button
                  type="button"
                  onClick={removeCompanion}
                  className="flex-1 rounded-lg bg-rose-600 px-3 py-2 text-xs font-semibold text-white"
                >
                  Delete
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmingDelete(true)}
              className="w-full rounded-xl border border-zinc-800 px-5 py-3 text-sm font-medium text-zinc-500 transition-colors hover:border-zinc-700 hover:text-zinc-300"
            >
              Delete {companion.name}
            </button>
          )}
        </div>
      </div>

      {viewing !== null && ordered[viewing] && (
        <PhotoViewer
          photos={ordered}
          startIndex={viewing}
          name={companion.name}
          profilePhotoId={companion.profilePhotoId ?? null}
          busy={settingProfile || deletingPhoto !== null}
          onClose={() => setViewing(null)}
          onSetProfile={chooseProfile}
          onDelete={async (photo) => {
            /*
             * Shut the viewer BEFORE the delete lands. Leaving it open on a
             * photograph that no longer exists is how an index ends up
             * pointing at somebody else's picture.
             */
            setViewing(null);
            await removePhoto(photo);
          }}
        />
      )}

      {arrived && (
        <PhotoReadyToast
          photo={arrived}
          name={companion.name}
          onView={() => {
            const at = ordered.findIndex((p) => p.id === arrived.id);
            if (at >= 0) setViewing(at);
            setArrived(null);
          }}
          onDismiss={() => setArrived(null)}
        />
      )}
    </div>
  );
}

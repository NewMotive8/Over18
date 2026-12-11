import TabSwitch from '../TabSwitch';

export type CompanionTab = 'add' | 'gallery';

/**
 * + Add / Gallery, where a character somebody else made has About / Posts.
 *
 * ── WHY THERE IS NO "ABOUT" ─────────────────────────────────────────────────
 *
 * About tells you who a character is: her story, her attributes, the things
 * an operator wrote about her. A companion somebody built five minutes ago
 * has no such story to read -- they chose every one of those attributes
 * themselves, on the screen before this one. A tab repeating their own
 * choices back at them would be the least interesting thing on the page.
 *
 * What they do want from that half of the bar is MORE OF HER, so the slot
 * holds the wardrobe instead.
 *
 * "Gallery" rather than "Posts" because nothing here is posted. These
 * photographs are private to one account and always were; a word implying an
 * audience would be the wrong promise. A catalogue character keeps Posts.
 */
export default function CompanionTabs({
  active,
  onChange,
  photoCount,
}: {
  active: CompanionTab;
  onChange: (tab: CompanionTab) => void;
  photoCount?: number;
}) {
  return (
    <TabSwitch<CompanionTab>
      label="Companion sections"
      active={active}
      onChange={onChange}
      tabs={[
        { key: 'add', label: '+ Add' },
        { key: 'gallery', label: photoCount ? `Gallery · ${photoCount}` : 'Gallery' },
      ]}
    />
  );
}

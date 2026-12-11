import TabSwitch from '../TabSwitch';

export type ProfileTab = 'about' | 'posts';

/**
 * About / Posts tab switcher (US-29 / brief §2). Presentational + controlled.
 *
 * The bar itself is `TabSwitch`, shared with the My AI companion page so the
 * two never drift apart. This component owns only which tabs a character who
 * belongs to the catalogue has, and what they are called.
 */
export default function ProfileTabs({
  active,
  onChange,
  postsCount,
}: {
  active: ProfileTab;
  onChange: (tab: ProfileTab) => void;
  postsCount?: number;
}) {
  return (
    <TabSwitch<ProfileTab>
      label="Profile sections"
      active={active}
      onChange={onChange}
      tabs={[
        { key: 'about', label: 'About' },
        { key: 'posts', label: postsCount ? `Posts · ${postsCount}` : 'Posts' },
      ]}
    />
  );
}

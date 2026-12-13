import { HomeIcon, MusicIcon, PlayIcon, SettingsIcon } from './icons';

export type AppTab = 'home' | 'setlists' | 'practice' | 'settings';

interface Props {
  active: AppTab;
  onChange: (tab: AppTab) => void;
}

const TABS: Array<{ id: AppTab; label: string; Icon: typeof HomeIcon }> = [
  { id: 'home', label: 'Home', Icon: HomeIcon },
  { id: 'setlists', label: 'Setlists', Icon: MusicIcon },
  { id: 'practice', label: 'Practice', Icon: PlayIcon },
  { id: 'settings', label: 'Settings', Icon: SettingsIcon },
];

export function BottomNav({ active, onChange }: Props) {
  return (
    <nav className="bottom-nav" aria-label="Main navigation">
      {TABS.map(({ id, label, Icon }) => (
        <button
          key={id}
          type="button"
          className={active === id ? 'active' : ''}
          aria-current={active === id ? 'page' : undefined}
          onClick={() => onChange(id)}
        >
          <Icon size={22} />
          <span>{label}</span>
        </button>
      ))}
    </nav>
  );
}

import type {ViewTab} from '../types/genealogy';

interface HeaderProps {
  activeTab: ViewTab;
  onSelectTab: (tab: ViewTab) => void;
  onOpenConnect: () => void;
  isGrampsConnected: boolean;
}

const NAV_ITEMS: Array<{id: ViewTab; label: string}> = [
  {id: 'atlas', label: 'Atlas'},
  {id: 'spiral', label: 'Timeline'},
  {id: 'stories', label: 'Stories'},
  {id: 'tree', label: 'Tree'},
  {id: 'mapprep', label: 'Map Prep'},
  {id: 'archive', label: 'Archive'},
];

export function Header({
  activeTab,
  onSelectTab,
  onOpenConnect,
  isGrampsConnected,
}: HeaderProps) {
  return (
    <header className="h-14 shrink-0 bg-white border-b border-[#E4E1D9] px-5 lg:px-6 flex items-center justify-between gap-8 z-30">
      {/* Zone 1: Single wordmark */}
      <button
        type="button"
        onClick={() => onSelectTab('atlas')}
        className="font-display text-[21px] font-semibold tracking-tight text-[#1B1E23] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] rounded-sm"
      >
        ChronoAtlas
      </button>

      {/* Zone 2: Clean single-line navigation links */}
      <nav
        aria-label="Primary"
        className="flex items-center gap-6 lg:gap-8 overflow-x-auto no-scrollbar"
      >
        {NAV_ITEMS.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`relative py-1.5 text-sm font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1E3A5F] rounded-sm ${
                active ? 'text-[#1E3A5F]' : 'text-[#5C616B] hover:text-[#1B1E23]'
              }`}
            >
              {item.label}
              {active && (
                <span
                  aria-hidden="true"
                  className="absolute left-0 right-0 -bottom-[15px] h-[2px] bg-[#1E3A5F]"
                />
              )}
            </button>
          );
        })}
      </nav>

      {/* Zone 3: Single primary action */}
      <div className="flex items-center shrink-0">
        <button
          type="button"
          onClick={onOpenConnect}
          className="px-4 py-1.5 text-xs font-medium text-white bg-[#1E3A5F] hover:bg-[#162C49] rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-offset-2 focus-visible:ring-[#1E3A5F]"
        >
          {isGrampsConnected ? 'Gramps Connected' : 'Connect Gramps'}
        </button>
      </div>
    </header>
  );
}

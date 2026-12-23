import { NavLink, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { House, Clock3, ChartNoAxesColumn, LayoutGrid } from 'lucide-react';

const tabs = [
  { path: '/home', label: 'nav.home', icon: House },
  { path: '/timeline', label: 'routine.timeline', icon: Clock3 },
  { path: '/insights', label: 'routine.insights', icon: ChartNoAxesColumn },
  { path: '/more', label: 'nav.more', icon: LayoutGrid },
];

export function BottomNav() {
  const { t } = useTranslation();
  const { pathname } = useLocation();

  return (
    <nav className="bottom-nav routine-nav fixed inset-x-0 bottom-0 z-50">
      <div className="bottom-nav-inner max-w-lg mx-auto flex">
        {tabs.map(({ path, label, icon: Icon }) => (
          <NavLink
            key={path}
            to={path}
            className={({ isActive }) =>
              isActive || (path === '/insights' && pathname === '/stats') ? 'selected' : ''
            }
          >
            <span><Icon size={22} /></span>
            {t(label)}
          </NavLink>
        ))}
      </div>
    </nav>
  );
}

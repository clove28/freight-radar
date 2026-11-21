/**
 * 应用骨架：路由 + 底部导航
 *
 * 改版（P-01）：从 6 个 tab 收缩到 4 个 —— 首页 / 账本 / 生活 / 我的。
 * 找货、问一问、订单已从导航移除（数据源不在自己手里，先不做），
 * 但路由保留，历史链接与详情页不失效。
 */
import { NavLink, Route, Routes } from 'react-router-dom';
import Icon, { type IconName } from './components/Icon';
import Home from './pages/Home';
import Record from './pages/Record';
import Life from './pages/Life';
import LoadHall from './pages/LoadHall';
import LoadDetail from './pages/LoadDetail';
import Assistant from './pages/Assistant';
import Books from './pages/Books';
import Orders from './pages/Orders';
import OrderDetail from './pages/OrderDetail';
import VehiclePage from './pages/VehiclePage';
import Credits from './pages/Credits';
import PostCargo from './pages/PostCargo';
import Login from './pages/Login';

const NAV: Array<{ to: string; label: string; end: boolean; icon: IconName }> = [
  { to: '/', label: '首页', end: true, icon: 'home' },
  { to: '/books', label: '账本', end: false, icon: 'book' },
  { to: '/life', label: '生活', end: false, icon: 'wallet' },
  { to: '/me', label: '我的', end: false, icon: 'truck' },
];

export default function App() {
  return (
    <div className="app-shell">
      <div className="page">
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/record" element={<Record />} />
          <Route path="/life" element={<Life />} />
          <Route path="/hall" element={<LoadHall />} />
          <Route path="/cargos/:id" element={<LoadDetail />} />
          <Route path="/assistant" element={<Assistant />} />
          <Route path="/books" element={<Books />} />
          <Route path="/orders" element={<Orders />} />
          <Route path="/orders/:id" element={<OrderDetail />} />
          <Route path="/me" element={<VehiclePage />} />
          <Route path="/credits" element={<Credits />} />
          <Route path="/post" element={<PostCargo />} />
          <Route path="/login" element={<Login />} />
        </Routes>
      </div>
      <nav className="bottom-nav">
        {NAV.map(n => (
          <NavLink
            key={n.to}
            to={n.to}
            end={n.end}
            className={({ isActive }) => `nav-item ${isActive ? 'on' : ''}`}
          >
            <Icon name={n.icon} />
            {n.label}
          </NavLink>
        ))}
      </nav>
    </div>
  );
}

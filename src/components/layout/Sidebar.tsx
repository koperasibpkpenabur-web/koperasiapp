import { NavLink } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { useUI } from '../../context/UIContext';
import { useReturns } from '../../context/ReturnContext';

const Sidebar = () => {
  const { user } = useAuth();
  const { isMobileNavOpen, closeMobileNav, isSidebarCollapsed } = useUI();
  const { pendingCount } = useReturns();

  if (!user) return null;

  return (
    <aside
      className={`sidebar ${isMobileNavOpen ? 'mobile-open' : ''} ${
        isSidebarCollapsed ? 'sidebar-collapsed' : ''
      }`}
    >
      <div className="sidebar-header">
        <div className="sidebar-logo-wrap" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', marginBottom: '8px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: '15px' }}>
            <img src={`${import.meta.env.BASE_URL}Logo Aksara.png`} alt="AKSARA" className="sidebar-logo" style={{ height: '60px', width: 'auto' }} />
            <img src={`${import.meta.env.BASE_URL}logo_koperasi2.png`} alt="Koperasi" className="sidebar-logo" style={{ height: '60px', width: 'auto', filter: 'grayscale(100%) brightness(1.2)' }} />
          </div>
          <h1 className="sidebar-logo-text" style={{ marginTop: '12px', marginBottom: '2px', fontSize: '1.4rem', fontWeight: 800, color: '#ffffff', letterSpacing: '0.05em', lineHeight: 1 }}>AKSARA</h1>
          <p className="sidebar-logo-subtext" style={{ margin: 0, fontSize: '0.72rem', color: 'rgba(255,255,255,0.7)', fontWeight: 600, letterSpacing: '0.02em', textTransform: 'uppercase', textAlign: 'center' }}>Akses Sistem Administrasi Koperasi BPK PENABUR</p>
        </div>
        <div className="sidebar-title-row">
          <button
            className="sidebar-close-btn"
            onClick={closeMobileNav}
            aria-label="Tutup Menu"
            title="Tutup Menu"
          >
            ✕
          </button>
        </div>
        {(user.role === 'sekolah' || user.role === 'guru_ots') && (
          <div className="sidebar-school-level">
            Jenjang: <span className="level-badge">{user.schoolLevel || 'Semua Jenjang'}</span>
          </div>
        )}
      </div>

      <nav className="sidebar-nav">
        <ul>
          {/* Admin menu items */}
          {user.role === 'admin' && (
            <>
              <li>
                <NavLink
                  to="/admin"
                  end
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📊</span>
                  <span className="nav-text">Dashboard</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/admin/users"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">👥</span>
                  <span className="nav-text">Manajemen User</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/admin/kanvas-students"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🎓</span>
                  <span className="nav-text">Akun Siswa Kanvas</span>
                </NavLink>
              </li>
            </>
          )}

          {/* Kopkar menu items */}
          {user.role === 'kopkar' && (
            <>
              <li>
                <NavLink
                  to="/kopkar"
                  end
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🏠</span>
                  <span className="nav-text">Menu Utama</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/pesanan"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🛒</span>
                  <span className="nav-text">Manajemen Pesanan</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/pelunasan"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">💰</span>
                  <span className="nav-text">Manajemen Pelunasan</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/barang"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📦</span>
                  <span className="nav-text">Manajemen Barang</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/vendor"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🏭</span>
                  <span className="nav-text">Manajemen Vendor</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/retur"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">↩️</span>
                  <span className="nav-text" style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', width: '100%' }}>
                    Retur Masuk
                    {pendingCount > 0 && (
                      <span
                        style={{
                          background: '#e11d48',
                          color: '#ffffff',
                          fontSize: '0.72rem',
                          fontWeight: 700,
                          padding: '1px 7px',
                          borderRadius: '99px',
                          marginLeft: '6px',
                        }}
                      >
                        {pendingCount}
                      </span>
                    )}
                  </span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/notifikasi"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📢</span>
                  <span className="nav-text">Pengumuman</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/kopkar/rekap"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📊</span>
                  <span className="nav-text">Rekap Pesanan</span>
                </NavLink>
              </li>
            </>
          )}

          {/* Pengurus menu items */}
          {user.role === 'pengurus' && (
            <>
              <li>
                <NavLink
                  to="/pengurus"
                  end
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📈</span>
                  <span className="nav-text">Dashboard Eksekutif</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/pengurus/vendor"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🏭</span>
                  <span className="nav-text">Manajemen Vendor</span>
                </NavLink>
              </li>
            </>
          )}

          {/* School & Guru OTS menu items */}
          {(user.role === 'sekolah' || user.role === 'guru_ots') && (
            <>
              <li>
                <NavLink
                  to="/school"
                  end
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🏠</span>
                  <span className="nav-text">Menu Utama</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/school/pemesanan"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🛒</span>
                  <span className="nav-text">Pemesanan Barang</span>
                </NavLink>
              </li>
              {user.role === 'sekolah' && (
                <li>
                  <NavLink
                    to="/school/kanvas-orders"
                    className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                    onClick={closeMobileNav}
                  >
                    <span className="nav-icon">🎒</span>
                    <span className="nav-text">Pesanan Kanvas Siswa</span>
                  </NavLink>
                </li>
              )}
              {user.role === 'sekolah' && (
                <li>
                  <NavLink
                    to="/school/stok-mutasi"
                    className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                    onClick={closeMobileNav}
                  >
                    <span className="nav-icon">📦</span>
                    <span className="nav-text">Stok &amp; Mutasi Sekolah</span>
                  </NavLink>
                </li>
              )}
              {user.role === 'sekolah' && (
                <li>
                  <NavLink
                    to="/school/retur"
                    className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                    onClick={closeMobileNav}
                  >
                    <span className="nav-icon">↩️</span>
                    <span className="nav-text">Retur Barang</span>
                  </NavLink>
                </li>
              )}
              <li>
                <NavLink
                  to="/school/rekap"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📊</span>
                  <span className="nav-text">Rekap Pesanan</span>
                </NavLink>
              </li>
              {user.role === 'sekolah' && (
                <li>
                  <NavLink
                    to="/school/pelunasan"
                    className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                    onClick={closeMobileNav}
                  >
                    <span className="nav-icon">💳</span>
                    <span className="nav-text">Pelunasan Tagihan</span>
                  </NavLink>
                </li>
              )}
            </>
          )}

          {/* Koordinator Jenjang menu items */}
          {user.role === 'koordinator_jenjang' && (
            <>
              <li>
                <NavLink
                  to="/koordinator"
                  end
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🏠</span>
                  <span className="nav-text">Dashboard Jenjang</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/koordinator/rekonsiliasi"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">📦</span>
                  <span className="nav-text">Rekonsiliasi Kirim</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/koordinator/mutasi"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🔄</span>
                  <span className="nav-text">Persetujuan Mutasi</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/koordinator/stok"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🏬</span>
                  <span className="nav-text">Stok &amp; Retur Akhir</span>
                </NavLink>
              </li>
              <li>
                <NavLink
                  to="/koordinator/audit-kanvas"
                  className={({ isActive }) => (isActive ? 'nav-link active' : 'nav-link')}
                  onClick={closeMobileNav}
                >
                  <span className="nav-icon">🎒</span>
                  <span className="nav-text">Audit Kanvas</span>
                </NavLink>
              </li>
            </>
          )}
        </ul>
      </nav>

      {/* Sidebar Footer */}
      <div className="sidebar-bottom-section">
        <div className="sidebar-footer-brand">
          © 2026 AKSARA • Akses Sistem Administrasi Koperasi BPK PENABUR
        </div>
      </div>
    </aside>
  );
};

export default Sidebar;

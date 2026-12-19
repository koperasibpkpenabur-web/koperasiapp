import { useState, useEffect, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../../lib/supabase';
import { useAuth } from '../../context/AuthContext';
import type { UserRole, SchoolLevel } from '../../types';
import './admin.css';

const UserManagement = () => {
  const { addUser, updateUser, deleteUser, updateUserPassword } = useAuth();

  const [serverUsers, setServerUsers] = useState<any[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  const [showModal, setShowModal] = useState(false);
  const [editMode, setEditMode] = useState(false);
  const [editTargetId, setEditTargetId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [filterRole, setFilterRole] = useState<string>('all');
  const [filterLevel, setFilterLevel] = useState<string>('all');
  
  // Menu action state
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  // Edit Password state
  const [showEditPassModal, setShowEditPassModal] = useState(false);
  const [editPassUserId, setEditPassUserId] = useState('');
  const [editPassUserName, setEditPassUserName] = useState('');
  const [editNewPassword, setEditNewPassword] = useState('');
  const [editPassError, setEditPassError] = useState('');

  // Form state
  const [formName, setFormName] = useState('');
  const [formUsername, setFormUsername] = useState('');
  const [formPassword, setFormPassword] = useState('');
  const [formRole, setFormRole] = useState<UserRole>('sekolah');
  const [formSchoolName, setFormSchoolName] = useState('');
  const [formSchoolLevel, setFormSchoolLevel] = useState<SchoolLevel>('SMP');
  const [formError, setFormError] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  const [sortField, setSortField] = useState<'name' | 'username' | 'role' | 'schoolName' | 'createdAt'>('createdAt');
  const [sortOrder, setSortOrder] = useState<'asc' | 'desc'>('desc');

  const fetchUsers = async (retryCount = 0) => {
    setLoading(true);
    setFetchError(null);
    let query = supabase.from('app_users').select('*', { count: 'exact' });

    if (search) {
      query = query.or(`name.ilike.%${search}%,username.ilike.%${search}%,school_name.ilike.%${search}%`);
    }
    if (filterRole !== 'all') {
      query = query.eq('role', filterRole);
    }
    if (filterRole === 'sekolah' && filterLevel !== 'all') {
      query = query.eq('school_level', filterLevel);
    }

    const dbSortField = sortField === 'schoolName' ? 'school_name' : 
                        sortField === 'createdAt' ? 'created_at' : sortField;
                        
    query = query.order(dbSortField, { ascending: sortOrder === 'asc' });

    const from = (currentPage - 1) * itemsPerPage;
    const to = from + itemsPerPage - 1;
    query = query.range(from, to);

    const { data, count, error } = await query;
    if (error) {
      if (retryCount < 1) {
        setTimeout(() => fetchUsers(retryCount + 1), 800);
        return;
      }
      setFetchError('Koneksi ke server terputus sementara. Silakan klik Muat Ulang.');
    } else if (data) {
      setServerUsers(data.map(u => ({
        id: u.id,
        username: u.username,
        password: u.password || '',
        name: u.name,
        role: u.role,
        schoolName: u.school_name,
        schoolLevel: u.school_level,
        createdAt: u.created_at,
      })));
      if (count !== null) setTotalCount(count);
    }
    setLoading(false);
  };

  useEffect(() => {
    fetchUsers();
  }, [search, filterRole, filterLevel, sortField, sortOrder, currentPage, itemsPerPage]);

  const resetForm = () => {
    setFormName('');
    setFormUsername('');
    setFormPassword('');
    setFormRole('sekolah');
    setFormSchoolName('');
    setFormSchoolLevel('SMP');
    setFormError('');
    setShowPassword(false);
  };

  const handleOpenModal = () => {
    resetForm();
    setEditMode(false);
    setEditTargetId(null);
    setShowModal(true);
  };

  const handleOpenEditModal = (u: any) => {
    setFormName(u.name);
    setFormUsername(u.username);
    setFormPassword('');
    setFormRole(u.role);
    setFormSchoolName(u.schoolName || '');
    setFormSchoolLevel(u.schoolLevel || 'SMP');
    setFormError('');
    setEditMode(true);
    setEditTargetId(u.id);
    setShowModal(true);
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setEditMode(false);
    setEditTargetId(null);
    resetForm();
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!formName.trim() || !formUsername.trim()) {
      setFormError('Nama dan Username wajib diisi');
      return;
    }

    if (!editMode && (!formPassword || formPassword.trim().length < 6)) {
      setFormError('Password minimal 6 karakter');
      return;
    }

    const isSchoolOrOts = formRole === 'sekolah' || formRole === 'guru_ots';
    const isCoordinator = formRole === 'koordinator_jenjang';
    if (formRole === 'sekolah' && !formSchoolName.trim()) {
      setFormError('Nama sekolah wajib diisi untuk role Sekolah');
      return;
    }

    const resolvedSchoolName = isSchoolOrOts
      ? (formSchoolName.trim() || 'On The Spot Koperasi')
      : isCoordinator
        ? (formSchoolName.trim() || `Koordinator Jenjang ${formSchoolLevel}`)
        : undefined;
    const resolvedSchoolLevel = (isSchoolOrOts || isCoordinator) ? formSchoolLevel : undefined;

    if (editMode && editTargetId) {
      const updates = {
        name: formName.trim(),
        username: formUsername.trim(),
        role: formRole,
        schoolName: resolvedSchoolName,
        schoolLevel: resolvedSchoolLevel,
      };
      
      const result = await updateUser(editTargetId, updates);
      if (result.success) {
        await fetchUsers();
        handleCloseModal();
      } else {
        setFormError(result.error || 'Gagal mengubah user');
      }
    } else {
      const result = await addUser({
        name: formName.trim(),
        username: formUsername.trim(),
        password: formPassword,
        role: formRole,
        schoolName: resolvedSchoolName,
        schoolLevel: resolvedSchoolLevel,
      });

      if (result.success) {
        await fetchUsers();
        handleCloseModal();
      } else {
        setFormError(result.error || 'Gagal menambahkan user');
      }
    }
  };

  const handleDelete = async (id: string, name: string) => {
    if (window.confirm(`Hapus akun "${name}"? Tindakan ini tidak dapat dibatalkan.`)) {
      await deleteUser(id);
      await fetchUsers();
    }
  };

  const handleOpenEditPass = (id: string, name: string) => {
    setEditPassUserId(id);
    setEditPassUserName(name);
    setEditNewPassword('');
    setEditPassError('');
    setShowPassword(false);
    setShowEditPassModal(true);
  };

  const handleEditPassSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (editNewPassword.length < 6) {
      setEditPassError('Password minimal 6 karakter');
      return;
    }
    const result = await updateUserPassword(editPassUserId, editNewPassword);
    if (result.success) {
      setShowEditPassModal(false);
      alert(`Password untuk ${editPassUserName} berhasil diubah.`);
    } else {
      setEditPassError(result.error || 'Gagal mengubah password');
    }
  };

  const formatDate = (dateStr: string) => {
    return new Date(dateStr).toLocaleDateString('id-ID', {
      day: 'numeric',
      month: 'short',
      year: 'numeric',
    });
  };

  const getRoleLabel = (role: UserRole) => {
    const labels: Record<UserRole, string> = {
      admin: 'Admin',
      kopkar: 'Kopkar',
      sekolah: 'Sekolah',
      pengurus: 'Pengurus',
      guru_ots: 'Guru on the Spot',
      koordinator_jenjang: 'Koordinator Jenjang',
    };
    return labels[role] || role;
  };

  const exportToExcel = async () => {
    let query = supabase.from('app_users').select('*');
    if (search) {
      query = query.or(`name.ilike.%${search}%,username.ilike.%${search}%,school_name.ilike.%${search}%`);
    }
    if (filterRole !== 'all') {
      query = query.eq('role', filterRole);
    }
    if (filterRole === 'sekolah' && filterLevel !== 'all') {
      query = query.eq('school_level', filterLevel);
    }
    
    const dbSortField = sortField === 'schoolName' ? 'school_name' : 
                        sortField === 'createdAt' ? 'created_at' : sortField;
    query = query.order(dbSortField, { ascending: sortOrder === 'asc' });

    const { data, error } = await query;
    if (error || !data) {
      alert('Gagal mengambil data untuk export');
      return;
    }

    if (sortField === 'schoolName') {
      data.sort((a: any, b: any) => {
        const comp = (a.school_name || '').localeCompare(b.school_name || '', 'id', { numeric: true, sensitivity: 'base' });
        return sortOrder === 'asc' ? comp : -comp;
      });
    }

    const exportData = data.map((u: any) => ({
      'Nama PIC': u.name,
      'Username': u.username,
      'Password': u.password || 'Terenkripsi (Auth)',
      'Role': getRoleLabel(u.role),
      'Nama Sekolah': u.school_name || '-',
      'Jenjang': u.school_level || '-',
      'Tanggal Dibuat': formatDate(u.created_at),
    }));

    const worksheet = XLSX.utils.json_to_sheet(exportData);
    const workbook = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(workbook, worksheet, 'Data Akun');
    XLSX.writeFile(workbook, 'Data_Akun_Koperasi.xlsx');
  };

  const handleSort = (field: 'name' | 'username' | 'role' | 'schoolName' | 'createdAt') => {
    if (sortField === field) {
      setSortOrder(sortOrder === 'asc' ? 'desc' : 'asc');
    } else {
      setSortField(field);
      setSortOrder('asc');
    }
  };

  return (
    <div className="user-management">
      <h2>Manajemen Pengguna (Sekolah & Koperasi)</h2>

      <div className="user-toolbar">
        <div className="user-toolbar-left">
          <input
            type="text"
            className="search-input"
            placeholder="Cari nama, username, atau sekolah..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <select
            className="filter-select"
            value={filterRole}
            onChange={(e) => setFilterRole(e.target.value)}
          >
            <option value="all">Semua Role</option>
            <option value="admin">Admin</option>
            <option value="pengurus">Pengurus Koperasi</option>
            <option value="kopkar">Karyawan Kopkar</option>
            <option value="sekolah">Sekolah</option>
            <option value="guru_ots">Guru on the Spot</option>
            <option value="koordinator_jenjang">Koordinator Jenjang</option>
          </select>

          {(filterRole === 'sekolah' || filterRole === 'koordinator_jenjang') && (
            <select
              className="filter-select"
              value={filterLevel}
              onChange={(e) => setFilterLevel(e.target.value)}
            >
              <option value="all">Semua Jenjang</option>
              <option value="TK">Jenjang TK</option>
              <option value="SD">Jenjang SD</option>
              <option value="SMP">Jenjang SMP</option>
              <option value="SMA">Jenjang SMA</option>
              <option value="SPK">Jenjang SPK (Gabungan Semua SPK)</option>
              <option value="SPK-SD">Jenjang SPK (Primary)</option>
              <option value="SPK-SMP">Jenjang SPK (Lower Sec)</option>
              <option value="SPK-SMA">Jenjang SPK (Upper Sec)</option>
            </select>
          )}
        </div>

        <div style={{ display: 'flex', gap: '10px' }}>
          <button className="btn-secondary" onClick={exportToExcel} title="Export ke Excel" style={{ padding: '8px 16px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer', fontWeight: 600 }}>
            📥 Export Excel
          </button>
          <button className="btn-primary" onClick={handleOpenModal}>
            + Tambah Akun Baru
          </button>
        </div>
      </div>

      <div className="user-table-container">
        {loading ? (
          <div style={{ padding: '20px', textAlign: 'center' }}>Memuat data...</div>
        ) : serverUsers.length > 0 ? (
          <table className="user-table">
            <thead>
              <tr>
                <th onClick={() => handleSort('name')} style={{ cursor: 'pointer' }}>Nama PIC {sortField === 'name' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                <th onClick={() => handleSort('username')} style={{ cursor: 'pointer' }}>Username {sortField === 'username' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                <th>Password</th>
                <th onClick={() => handleSort('role')} style={{ cursor: 'pointer' }}>Role {sortField === 'role' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                <th onClick={() => handleSort('schoolName')} style={{ cursor: 'pointer' }}>Nama Sekolah {sortField === 'schoolName' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                <th>Jenjang</th>
                <th onClick={() => handleSort('createdAt')} style={{ cursor: 'pointer' }}>Dibuat {sortField === 'createdAt' && (sortOrder === 'asc' ? '↑' : '↓')}</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {serverUsers.map((u) => (
                <tr key={u.id}>
                  <td><strong>{u.name}</strong></td>
                  <td><code>{u.username}</code></td>
                  <td>{u.password ? <code>{u.password}</code> : <span style={{ color: '#64748b', fontSize: '12px' }}>•••••••• (Aman)</span>}</td>
                  <td>
                    <span className={`role-badge ${u.role}`}>{getRoleLabel(u.role)}</span>
                  </td>
                  <td>{u.schoolName || '-'}</td>
                  <td>
                    {u.schoolLevel ? (
                      <span className={`badge-level ${u.schoolLevel}`}>
                        {u.schoolLevel}
                      </span>
                    ) : (
                      '-'
                    )}
                  </td>
                  <td>{formatDate(u.createdAt)}</td>
                  <td>
                    <div style={{ position: 'relative' }}>
                      <button
                        onClick={() => setOpenMenuId(openMenuId === u.id ? null : u.id)}
                        style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: '20px', padding: '4px 10px' }}
                        title="Opsi"
                      >
                        ⋮
                      </button>
                      {openMenuId === u.id && (
                        <div style={{
                          position: 'absolute',
                          right: '100%',
                          top: 0,
                          marginRight: '8px',
                          background: 'white',
                          border: '1px solid #e2e8f0',
                          borderRadius: '6px',
                          zIndex: 10,
                          boxShadow: '0 4px 12px rgba(0,0,0,0.15)',
                          minWidth: '150px',
                          overflow: 'hidden'
                        }}>
                          <button
                            onClick={() => { handleOpenEditModal(u); setOpenMenuId(null); }}
                            style={{ display: 'block', width: '100%', padding: '10px 16px', background: 'none', border: 'none', borderBottom: '1px solid #f1f5f9', textAlign: 'left', cursor: 'pointer', fontSize: '0.9rem', color: '#1e293b' }}
                          >
                            ✏️ Edit Akun
                          </button>
                          <button
                            onClick={() => { handleOpenEditPass(u.id, u.name); setOpenMenuId(null); }}
                            style={{ display: 'block', width: '100%', padding: '10px 16px', background: 'none', border: 'none', borderBottom: '1px solid #f1f5f9', textAlign: 'left', cursor: 'pointer', fontSize: '0.9rem', color: '#1e293b' }}
                          >
                            🔑 Edit Password
                          </button>
                          {u.id !== 'admin-001' && (
                            <button
                              onClick={() => { handleDelete(u.id, u.name); setOpenMenuId(null); }}
                              style={{ display: 'block', width: '100%', padding: '10px 16px', background: 'none', border: 'none', textAlign: 'left', cursor: 'pointer', fontSize: '0.9rem', color: '#e11d48' }}
                            >
                              🗑️ Hapus User
                            </button>
                          )}
                        </div>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        ) : fetchError ? (
          <div className="empty-state" style={{ color: '#b91c1c' }}>
            <p>⚠️ {fetchError}</p>
            <button className="btn-primary" onClick={() => fetchUsers()} style={{ marginTop: '8px' }}>
              🔄 Muat Ulang Data
            </button>
          </div>
        ) : (
          <div className="empty-state">
            <p>Tidak ada pengguna ditemukan</p>
          </div>
        )}
      </div>

      {!loading && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px' }}>
          <div className="user-count" style={{ marginTop: 0 }}>
            Menampilkan {serverUsers.length} dari total {totalCount} akun pengguna
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: '16px' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: '8px' }}>
              <span style={{ fontSize: '0.88rem', color: '#64748b' }}>Tampilkan per halaman:</span>
              <select
                value={itemsPerPage}
                onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
                style={{ padding: '4px 8px', borderRadius: '4px', border: '1px solid #cbd5e1', outline: 'none' }}
              >
                <option value={10}>10</option>
                <option value={20}>20</option>
                <option value={50}>50</option>
              </select>
            </div>

            <div style={{ display: 'flex', gap: '8px' }}>
              <button 
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                style={{ padding: '6px 12px', border: '1px solid #cbd5e1', background: '#fff', borderRadius: '6px', cursor: currentPage === 1 ? 'not-allowed' : 'pointer', opacity: currentPage === 1 ? 0.5 : 1 }}
              >
                Sebelumnya
              </button>
              <button 
                onClick={() => setCurrentPage(prev => Math.min(Math.ceil(totalCount / itemsPerPage), prev + 1))}
                disabled={currentPage * itemsPerPage >= totalCount}
                style={{ padding: '6px 12px', border: '1px solid #cbd5e1', background: '#fff', borderRadius: '6px', cursor: currentPage * itemsPerPage >= totalCount ? 'not-allowed' : 'pointer', opacity: currentPage * itemsPerPage >= totalCount ? 0.5 : 1 }}
              >
                Selanjutnya
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add User Modal */}
      {showModal && (
        <div className="modal-overlay" onClick={handleCloseModal}>
          <div className="modal" style={{ maxWidth: '480px', maxHeight: '90vh', overflowY: 'auto' }} onClick={(e) => e.stopPropagation()}>
            <h3>{editMode ? 'Edit Akun Pengguna' : 'Tambah Akun Pengguna Baru'}</h3>
            <form className="modal-form" onSubmit={handleSubmit}>
              {formError && <div className="modal-error">{formError}</div>}

              <div className="form-group">
                <label htmlFor="name">Nama Lengkap / PIC *</label>
                <input
                  id="name"
                  type="text"
                  placeholder="Contoh: Budi Santoso / Ibu Ratna"
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  autoFocus
                />
              </div>

              <div className="form-group">
                <label htmlFor="newUsername">Username *</label>
                <input
                  id="newUsername"
                  type="text"
                  placeholder="Contoh: smpk1 / kopkar_staf"
                  value={formUsername}
                  onChange={(e) => setFormUsername(e.target.value)}
                />
              </div>

              {!editMode && (
                <div className="form-group">
                  <label htmlFor="newPassword">Password *</label>
                  <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                    <input
                      id="newPassword"
                      type={showPassword ? "text" : "password"}
                      placeholder="Minimal 6 karakter"
                      value={formPassword}
                      onChange={(e) => setFormPassword(e.target.value)}
                      style={{ width: '100%' }}
                    />
                  </div>
                  <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '0.8rem', cursor: 'pointer', fontWeight: 'normal', color: '#64748b' }}>
                    <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} style={{ width: 'auto', padding: 0 }} />
                    Tampilkan Password
                  </label>
                </div>
              )}

              <div className="form-group">
                <label htmlFor="role">Role Pengguna *</label>
                <select
                  id="role"
                  value={formRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as UserRole;
                    setFormRole(nextRole);
                    if (nextRole === 'koordinator_jenjang' && !['TK', 'SD', 'SMP', 'SMA', 'SPK'].includes(formSchoolLevel)) {
                      setFormSchoolLevel('SMP');
                    }
                  }}
                >
                  <option value="sekolah">Sekolah (PIC Pemesanan)</option>
                  <option value="koordinator_jenjang">Koordinator Jenjang (TK / SD / SMP / SMA / SPK)</option>
                  <option value="guru_ots">Guru on the Spot (Langsung di Koperasi)</option>
                  <option value="kopkar">Karyawan Koperasi</option>
                  <option value="pengurus">Pengurus Koperasi</option>
                  <option value="admin">Administrator</option>
                </select>
              </div>

              {formRole === 'koordinator_jenjang' && (
                <>
                  <div className="form-group">
                    <label htmlFor="coordLevel">Jenjang Binaan Koordinator *</label>
                    <select
                      id="coordLevel"
                      value={formSchoolLevel}
                      onChange={(e) => setFormSchoolLevel(e.target.value as SchoolLevel)}
                    >
                      <option value="TK">Jenjang TK (Semua TKK)</option>
                      <option value="SD">Jenjang SD (Semua SDK)</option>
                      <option value="SMP">Jenjang SMP (Semua SMPK)</option>
                      <option value="SMA">Jenjang SMA (Semua SMAK)</option>
                      <option value="SPK">Jenjang SPK (Gabungan Semua Sekolah SPK)</option>
                    </select>
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '4px' }}>
                      Koordinator otomatis memantau seluruh unit sekolah, rekonsiliasi selisih, mutasi antar sekolah, stok akhir, dan audit Kanvas pada jenjang ini.
                    </div>
                  </div>
                  <div className="form-group">
                    <label htmlFor="coordUnitName">Label Unit / Keterangan (Opsional)</label>
                    <input
                      id="coordUnitName"
                      type="text"
                      placeholder={`Contoh: Koordinator Jenjang ${formSchoolLevel}`}
                      value={formSchoolName}
                      onChange={(e) => setFormSchoolName(e.target.value)}
                    />
                  </div>
                </>
              )}

              {(formRole === 'sekolah' || formRole === 'guru_ots') && (
                <>
                  <div className="form-group">
                    <label htmlFor="schoolName">{formRole === 'guru_ots' ? 'Nama Asal Sekolah / Keterangan Unit (Opsional)' : 'Nama Sekolah *'}</label>
                    <input
                      id="schoolName"
                      type="text"
                      placeholder={formRole === 'guru_ots' ? 'Contoh: On The Spot Koperasi / SMPK 1' : 'Contoh: SMPK 1 PENABUR Jakarta'}
                      value={formSchoolName}
                      onChange={(e) => setFormSchoolName(e.target.value)}
                      required={formRole === 'sekolah'}
                    />
                  </div>

                  <div className="form-group">
                    <label htmlFor="schoolLevel">Jenjang Pendidikan Sekolah *</label>
                    <select
                      id="schoolLevel"
                      value={formSchoolLevel}
                      onChange={(e) => setFormSchoolLevel(e.target.value as SchoolLevel)}
                    >
                      {formRole === 'guru_ots' && <option value="SEMUA">Semua Jenjang (Umum / Bebas)</option>}
                      <option value="TK">TK (Taman Kanak-kanak)</option>
                      <option value="SD">SD (Sekolah Dasar)</option>
                      <option value="SMP">SMP (Sekolah Menengah Pertama)</option>
                      <option value="SMA">SMA (Sekolah Menengah Atas)</option>
                      <option value="SPK-SD">SPK (Primary)</option>
                      <option value="SPK-SMP">SPK (Lower Sec)</option>
                      <option value="SPK-SMA">SPK (Upper Sec)</option>
                    </select>
                    <div style={{ fontSize: '0.78rem', color: '#64748b', marginTop: '4px' }}>
                      {formRole === 'guru_ots'
                        ? 'Akun Guru on the Spot dapat memilih dan memesan barang lintas semua jenjang saat pemesanan.'
                        : 'Katalog barang saat pemesanan akan otomatis disesuaikan dengan jenjang ini.'}
                    </div>
                  </div>
                </>
              )}

              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={handleCloseModal}>
                  Batal
                </button>
                <button type="submit" className="btn-primary">
                  Simpan Akun
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Password Modal */}
      {showEditPassModal && (
        <div className="modal-overlay" onClick={() => setShowEditPassModal(false)}>
          <div className="modal" style={{ maxWidth: '400px' }} onClick={(e) => e.stopPropagation()}>
            <h3>Ubah Password - {editPassUserName}</h3>
            <form className="modal-form" onSubmit={handleEditPassSubmit}>
              {editPassError && <div className="modal-error">{editPassError}</div>}
              <div className="form-group">
                <label htmlFor="editNewPassword">Password Baru</label>
                <div style={{ position: 'relative', display: 'flex', alignItems: 'center' }}>
                  <input
                    id="editNewPassword"
                    type={showPassword ? "text" : "password"}
                    placeholder="Minimal 6 karakter"
                    value={editNewPassword}
                    onChange={(e) => setEditNewPassword(e.target.value)}
                    autoFocus
                    style={{ width: '100%' }}
                  />
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: '6px', marginTop: '6px', fontSize: '0.8rem', cursor: 'pointer', fontWeight: 'normal', color: '#64748b' }}>
                  <input type="checkbox" checked={showPassword} onChange={(e) => setShowPassword(e.target.checked)} style={{ width: 'auto', padding: 0 }} />
                  Tampilkan Password
                </label>
              </div>
              <div className="modal-actions">
                <button type="button" className="btn-secondary" onClick={() => setShowEditPassModal(false)}>
                  Batal
                </button>
                <button type="submit" className="btn-primary">
                  Simpan Password
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};

export default UserManagement;

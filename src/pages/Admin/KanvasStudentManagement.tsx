import { useState, useEffect, useRef, type ChangeEvent, type FormEvent } from 'react';
import * as XLSX from 'xlsx';
import { supabase } from '../../lib/supabase';
import type { SchoolLevel } from '../../types';
import KanvasTestingControlTab from './KanvasTestingControlTab';
import './admin.css';

interface StudentData {
  id: string;
  nisn?: string;
  name: string;
  school: string;
  level: string;
  grade?: string;
  studentType: 'dalam' | 'luar';
  nextLevel?: string | null;
  allowedLevels?: string[];
}

interface ParentAccount {
  id: string;
  auth_user_id: string | null;
  email: string;
  phone: string;
  full_name: string;
  students: StudentData[];
  active_student_id: string;
  created_at: string;
  updated_at: string;
}

const KanvasStudentManagement = () => {
  const [activeTab, setActiveTab] = useState<'students' | 'testing'>('students');
  const [accounts, setAccounts] = useState<ParentAccount[]>([]);
  const [loading, setLoading] = useState(false);
  const [fetchError, setFetchError] = useState<string | null>(null);

  // Filters
  const [search, setSearch] = useState('');
  const [filterLevel, setFilterLevel] = useState<string>('all');
  const [filterType, setFilterType] = useState<string>('all');
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 10;

  // Modal State Tambah Manual
  const [showModal, setShowModal] = useState(false);
  const [formEmail, setFormEmail] = useState('');
  const [formNisn, setFormNisn] = useState('');
  const [formStudentName, setFormStudentName] = useState('');
  const [formSchoolName, setFormSchoolName] = useState('');
  const [formSchoolLevel, setFormSchoolLevel] = useState<SchoolLevel>('SMP');
  const [formStudentClass, setFormStudentClass] = useState('Kelas 7');
  const [formStudentType, setFormStudentType] = useState<'dalam' | 'luar'>('dalam');
  const [formParentName, setFormParentName] = useState('');
  const [formPhone, setFormPhone] = useState('');
  const [formError, setFormError] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Import Status
  const [importStatus, setImportStatus] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchAccounts = async () => {
    setLoading(true);
    setFetchError(null);
    try {
      const { data, error } = await supabase
        .from('parent_accounts')
        .select('*', { count: 'exact' })
        .order('updated_at', { ascending: false });

      if (error) {
        throw error;
      }

      if (data) {
        const parsed: ParentAccount[] = data.map((d: any) => ({
          id: d.id,
          auth_user_id: d.auth_user_id,
          email: d.email || '',
          phone: d.phone || '-',
          full_name: d.full_name || 'Wali Murid',
          students: Array.isArray(d.students) ? d.students : [],
          active_student_id: d.active_student_id || 'std-1',
          created_at: d.created_at,
          updated_at: d.updated_at,
        }));
        setAccounts(parsed);
      }
    } catch (err: any) {
      console.error('Error fetching parent accounts:', err);
      setFetchError(err.message || 'Gagal memuat daftar akun siswa Kanvas.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchAccounts();
  }, []);

  // Filter Data
  const filteredAccounts = accounts.filter((acc) => {
    const sTerm = search.toLowerCase().trim();
    const matchesSearch =
      !sTerm ||
      acc.email.toLowerCase().includes(sTerm) ||
      acc.full_name.toLowerCase().includes(sTerm) ||
      acc.students.some(
        (st) =>
          st.name.toLowerCase().includes(sTerm) ||
          st.school.toLowerCase().includes(sTerm) ||
          (st.nisn && st.nisn.toLowerCase().includes(sTerm))
      );

    const matchesLevel =
      filterLevel === 'all' ||
      acc.students.some((st) => (st.level || '').toUpperCase() === filterLevel.toUpperCase());

    const matchesType =
      filterType === 'all' ||
      acc.students.some((st) => st.studentType === filterType);

    return matchesSearch && matchesLevel && matchesType;
  });

  // Pagination
  const totalPages = Math.ceil(filteredAccounts.length / itemsPerPage) || 1;
  const paginatedAccounts = filteredAccounts.slice(
    (currentPage - 1) * itemsPerPage,
    currentPage * itemsPerPage
  );

  // Total Siswa Terhitung
  const totalStudentsCount = accounts.reduce((sum, a) => sum + a.students.length, 0);
  const activeLoginCount = accounts.filter((a) => a.auth_user_id).length;

  // 1. Download Template Excel Siap Isi
  const downloadTemplate = () => {
    const templateRows = [
      {
        Email_Google: 'michael.wijaya@bpkpenaburjakarta.sch.id',
        NISN: '0123456789',
        Nama_Siswa: 'Michael Wijaya',
        Nama_Sekolah: 'SMPK 1 PENABUR',
        Jenjang: 'SMP',
        Kelas: 'Kelas 7',
        Tipe_Siswa: 'dalam',
        Nama_Orang_Tua: 'Bambang Wijaya',
        No_WhatsApp: '081234567890',
      },
      {
        Email_Google: 'clara.sari@gmail.com',
        NISN: '0129876543',
        Nama_Siswa: 'Clara Sari',
        Nama_Sekolah: 'SDK 2 PENABUR',
        Jenjang: 'SD',
        Kelas: 'Kelas 1',
        Tipe_Siswa: 'luar',
        Nama_Orang_Tua: 'Ibu Dewi',
        No_WhatsApp: '081987654321',
      },
    ];

    const ws = XLSX.utils.json_to_sheet(templateRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Template Siswa');
    XLSX.writeFile(wb, 'Template_Akun_Siswa_Kanvas.xlsx');
  };

  // 2. Export Seluruh Data Siswa ke Excel
  const exportToExcel = () => {
    const exportRows: any[] = [];
    filteredAccounts.forEach((acc) => {
      if (acc.students.length === 0) {
        exportRows.push({
          'Email Google': acc.email,
          'NISN': '-',
          'Nama Siswa': '-',
          'Nama Sekolah': '-',
          'Jenjang': '-',
          'Kelas': '-',
          'Tipe Siswa': '-',
          'Nama Orang Tua': acc.full_name,
          'No WhatsApp': acc.phone,
          'Status Login': acc.auth_user_id ? 'Sudah Login' : 'Belum Pernah Login',
          'Terakhir Diupdate': new Date(acc.updated_at).toLocaleString('id-ID'),
        });
      } else {
        acc.students.forEach((st) => {
          exportRows.push({
            'Email Google': acc.email,
            'NISN': st.nisn || '-',
            'Nama Siswa': st.name,
            'Nama Sekolah': st.school,
            'Jenjang': st.level,
            'Kelas': st.grade || '-',
            'Tipe Siswa': st.studentType === 'dalam' ? 'Siswa Dalam' : 'Siswa Luar',
            'Nama Orang Tua': acc.full_name,
            'No WhatsApp': acc.phone,
            'Status Login': acc.auth_user_id ? 'Sudah Login' : 'Belum Pernah Login',
            'Terakhir Diupdate': new Date(acc.updated_at).toLocaleString('id-ID'),
          });
        });
      }
    });

    const ws = XLSX.utils.json_to_sheet(exportRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Data Siswa Kanvas');
    XLSX.writeFile(wb, `Data_Siswa_Kanvas_${new Date().toISOString().split('T')[0]}.xlsx`);
  };

  // 3. Upload File Excel Siswa (Smart Upsert / Anti-Overwrite)
  const handleFileChange = (e: ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files.length > 0) {
      processExcelFile(e.target.files[0]);
    }
  };

  const processExcelFile = (file: File) => {
    setImportStatus(null);
    const reader = new FileReader();

    reader.onload = async (event) => {
      try {
        const buffer = event.target?.result as ArrayBuffer;
        if (!buffer) throw new Error('File tidak dapat dibaca');

        const workbook = XLSX.read(buffer, { type: 'buffer' });
        const sheetName = workbook.SheetNames[0];
        const rows: any[] = XLSX.utils.sheet_to_json(workbook.Sheets[sheetName]);

        if (rows.length === 0) {
          throw new Error('File Excel tidak memiliki data baris.');
        }

        let insertedCount = 0;
        let updatedCount = 0;

        for (const row of rows) {
          const rawEmail = String(row.Email_Google || row.email || row.Email || '').trim().toLowerCase();
          const studentName = String(row.Nama_Siswa || row.nama_siswa || row.Nama || '').trim();
          const schoolName = String(row.Nama_Sekolah || row.nama_sekolah || row.Sekolah || '').trim();
          const levelRaw = String(row.Jenjang || row.jenjang || row.Level || 'SD').trim().toUpperCase();
          const grade = String(row.Kelas || row.kelas || row.Class || '-').trim();
          const nisn = String(row.NISN || row.nisn || '').trim();
          const studentType = String(row.Tipe_Siswa || row.tipe_siswa || 'dalam').toLowerCase().includes('luar')
            ? 'luar'
            : 'dalam';
          const parentName = String(row.Nama_Orang_Tua || row.nama_orang_tua || `Orang Tua ${studentName}`).trim();
          const phone = String(row.No_WhatsApp || row.no_whatsapp || row.phone || '-').trim();

          if (!rawEmail || !studentName || !schoolName) {
            continue; // Lewati baris yang kolom wajibnya tidak lengkap
          }

          const studentObj: StudentData = {
            id: nisn ? `std-${nisn}` : `std-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
            nisn: nisn || undefined,
            name: studentName,
            school: schoolName,
            level: levelRaw,
            grade: grade,
            studentType: studentType,
            nextLevel: null,
            allowedLevels: [levelRaw],
          };

          // Cek apakah akun dengan email ini sudah ada
          const { data: existing } = await supabase
            .from('parent_accounts')
            .select('*')
            .ilike('email', rawEmail)
            .limit(1);

          if (existing && existing.length > 0) {
            // Smart Merge: Pertahankan anak yang sudah ada, tambahkan jika anak baru
            const oldAccount = existing[0];
            const currentStudents: StudentData[] = Array.isArray(oldAccount.students) ? oldAccount.students : [];
            const studentIdx = currentStudents.findIndex(
              (s) => s.name.toLowerCase() === studentName.toLowerCase() || (nisn && s.nisn === nisn)
            );

            let nextStudents: StudentData[];
            if (studentIdx >= 0) {
              // Update profil anak yang sudah ada
              nextStudents = [...currentStudents];
              nextStudents[studentIdx] = { ...nextStudents[studentIdx], ...studentObj };
            } else {
              // Tambahkan sebagai anak kedua / berikutnya (Multi-Siswa)
              nextStudents = [...currentStudents, studentObj];
            }

            await supabase
              .from('parent_accounts')
              .update({
                phone: phone !== '-' ? phone : oldAccount.phone,
                full_name: parentName || oldAccount.full_name,
                students: nextStudents,
                updated_at: new Date().toISOString(),
              })
              .eq('id', oldAccount.id);

            updatedCount++;
          } else {
            // Akun Baru
            await supabase.from('parent_accounts').insert([
              {
                email: rawEmail,
                phone: phone,
                full_name: parentName,
                active_student_id: studentObj.id,
                students: [studentObj],
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
              },
            ]);

            insertedCount++;
          }
        }

        setImportStatus({
          type: 'success',
          message: `Berhasil mengimpor data! ${insertedCount} akun baru ditambahkan, ${updatedCount} akun diperbarui.`,
        });
        await fetchAccounts();
      } catch (err: any) {
        setImportStatus({
          type: 'error',
          message: err.message || 'Gagal memproses file Excel.',
        });
      } finally {
        if (fileInputRef.current) fileInputRef.current.value = '';
      }
    };

    reader.readAsArrayBuffer(file);
  };

  // 4. Submit Tambah Manual (1 Siswa)
  const handleSubmitManual = async (e: FormEvent) => {
    e.preventDefault();
    setFormError('');
    setIsSubmitting(true);

    try {
      const cleanEmail = formEmail.trim().toLowerCase();
      if (!cleanEmail || !formStudentName.trim() || !formSchoolName.trim()) {
        throw new Error('Mohon lengkapi Email, Nama Siswa, dan Nama Sekolah.');
      }

      const studentObj: StudentData = {
        id: formNisn ? `std-${formNisn}` : `std-${Date.now()}`,
        nisn: formNisn.trim() || undefined,
        name: formStudentName.trim(),
        school: formSchoolName.trim(),
        level: formSchoolLevel,
        grade: formStudentClass.trim(),
        studentType: formStudentType,
        nextLevel: null,
        allowedLevels: [formSchoolLevel],
      };

      const parentName = formParentName.trim() || `Orang Tua ${formStudentName.trim()}`;
      const phone = formPhone.trim() || '-';

      // Cek duplikasi akun
      const { data: existing } = await supabase
        .from('parent_accounts')
        .select('*')
        .ilike('email', cleanEmail)
        .limit(1);

      if (existing && existing.length > 0) {
        const oldAccount = existing[0];
        const currentStudents: StudentData[] = Array.isArray(oldAccount.students) ? oldAccount.students : [];
        const studentIdx = currentStudents.findIndex(
          (s) => s.name.toLowerCase() === formStudentName.trim().toLowerCase()
        );

        let nextStudents: StudentData[];
        if (studentIdx >= 0) {
          nextStudents = [...currentStudents];
          nextStudents[studentIdx] = { ...nextStudents[studentIdx], ...studentObj };
        } else {
          nextStudents = [...currentStudents, studentObj];
        }

        await supabase
          .from('parent_accounts')
          .update({
            phone: phone !== '-' ? phone : oldAccount.phone,
            full_name: parentName,
            students: nextStudents,
            updated_at: new Date().toISOString(),
          })
          .eq('id', oldAccount.id);
      } else {
        await supabase.from('parent_accounts').insert([
          {
            email: cleanEmail,
            phone: phone,
            full_name: parentName,
            active_student_id: studentObj.id,
            students: [studentObj],
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          },
        ]);
      }

      setShowModal(false);
      resetManualForm();
      await fetchAccounts();
    } catch (err: any) {
      setFormError(err.message || 'Gagal menyimpan data akun.');
    } finally {
      setIsSubmitting(false);
    }
  };

  const resetManualForm = () => {
    setFormEmail('');
    setFormNisn('');
    setFormStudentName('');
    setFormSchoolName('');
    setFormSchoolLevel('SMP');
    setFormStudentClass('Kelas 7');
    setFormStudentType('dalam');
    setFormParentName('');
    setFormPhone('');
    setFormError('');
  };

  // 5. Hapus Akun Siswa
  const handleDeleteAccount = async (id: string, email: string) => {
    if (window.confirm(`Hapus akun Kanvas untuk email "${email}" beserta seluruh data siswanya?`)) {
      try {
        const { error } = await supabase.from('parent_accounts').delete().eq('id', id);
        if (error) throw error;
        await fetchAccounts();
      } catch (err: any) {
        alert('Gagal menghapus akun: ' + err.message);
      }
    }
  };

  return (
    <div className="user-management">
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: '14px' }}>
        <div>
          <h2>🎓 Manajemen Kanvas PENABUR (Admin)</h2>
          <p style={{ margin: 0, color: '#64748b', fontSize: '0.9rem' }}>
            Kelola akun siswa Kanvas, mode uji coba sebelum peluncuran, serta pembersihan pesanan uji coba.
          </p>
        </div>
      </div>

      {/* 2-Tab Navigation Bar */}
      <div
        style={{
          display: 'flex',
          gap: '8px',
          borderBottom: '2px solid #e2e8f0',
          marginBottom: '20px',
          flexWrap: 'wrap',
        }}
      >
        <button
          type="button"
          onClick={() => setActiveTab('students')}
          style={{
            padding: '10px 18px',
            border: 'none',
            borderBottom: activeTab === 'students' ? '3px solid #0F2C59' : '3px solid transparent',
            background: activeTab === 'students' ? '#f8fafc' : 'transparent',
            color: activeTab === 'students' ? '#0F2C59' : '#64748b',
            fontWeight: activeTab === 'students' ? 800 : 600,
            fontSize: '0.9rem',
            cursor: 'pointer',
            borderRadius: '8px 8px 0 0',
            transition: 'all 0.15s',
          }}
        >
          🎓 Data Akun Siswa Kanvas
        </button>

        <button
          type="button"
          onClick={() => setActiveTab('testing')}
          style={{
            padding: '10px 18px',
            border: 'none',
            borderBottom: activeTab === 'testing' ? '3px solid #d97706' : '3px solid transparent',
            background: activeTab === 'testing' ? '#fffbeb' : 'transparent',
            color: activeTab === 'testing' ? '#92400e' : '#64748b',
            fontWeight: activeTab === 'testing' ? 800 : 600,
            fontSize: '0.9rem',
            cursor: 'pointer',
            borderRadius: '8px 8px 0 0',
            transition: 'all 0.15s',
          }}
        >
          🧪 Kontrol Uji Coba & Reset Pesanan
        </button>
      </div>

      {activeTab === 'testing' ? (
        <KanvasTestingControlTab />
      ) : (
        <>
      {/* Ringkasan Statistik */}
      <div className="admin-stats" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: '14px', marginBottom: '20px' }}>
        <div className="stat-card" style={{ padding: '16px' }}>
          <div className="stat-label">Total Akun Orang Tua</div>
          <div className="stat-value" style={{ fontSize: '1.5rem', color: '#0F2C59' }}>{accounts.length}</div>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <div className="stat-label">Total Siswa Terdaftar</div>
          <div className="stat-value" style={{ fontSize: '1.5rem', color: '#D97706' }}>{totalStudentsCount}</div>
        </div>
        <div className="stat-card" style={{ padding: '16px' }}>
          <div className="stat-label">Akun Sudah Login Google</div>
          <div className="stat-value" style={{ fontSize: '1.5rem', color: '#059669' }}>{activeLoginCount}</div>
        </div>
      </div>

      {/* Status Alert Import */}
      {importStatus && (
        <div
          style={{
            padding: '12px 16px',
            borderRadius: '10px',
            marginBottom: '16px',
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            backgroundColor: importStatus.type === 'success' ? '#ecfdf5' : '#fef2f2',
            border: `1px solid ${importStatus.type === 'success' ? '#a7f3d0' : '#fecaca'}`,
            color: importStatus.type === 'success' ? '#065f46' : '#991b1b',
            fontSize: '0.88rem',
            fontWeight: 600,
          }}
        >
          <span>{importStatus.message}</span>
          <button
            onClick={() => setImportStatus(null)}
            style={{ background: 'transparent', border: 'none', cursor: 'pointer', fontWeight: 'bold' }}
          >
            ✕
          </button>
        </div>
      )}

      {/* Toolbar & Aksi Import/Export */}
      <div className="user-toolbar" style={{ gap: '12px', alignItems: 'center' }}>
        <div className="user-toolbar-left" style={{ gap: '10px' }}>
          <input
            type="text"
            className="search-input"
            placeholder="Cari email, nama siswa, atau NISN..."
            value={search}
            onChange={(e) => {
              setSearch(e.target.value);
              setCurrentPage(1);
            }}
            style={{ minWidth: '240px' }}
          />

          <select
            className="filter-select"
            value={filterLevel}
            onChange={(e) => {
              setFilterLevel(e.target.value);
              setCurrentPage(1);
            }}
          >
            <option value="all">Semua Jenjang</option>
            <option value="TK">Jenjang TK</option>
            <option value="SD">Jenjang SD</option>
            <option value="SMP">Jenjang SMP</option>
            <option value="SMA">Jenjang SMA</option>
            <option value="SMK">Jenjang SMK</option>
          </select>

          <select
            className="filter-select"
            value={filterType}
            onChange={(e) => {
              setFilterType(e.target.value);
              setCurrentPage(1);
            }}
          >
            <option value="all">Semua Asal Siswa</option>
            <option value="dalam">Siswa Dalam PENABUR</option>
            <option value="luar">Siswa Baru dari Luar</option>
          </select>
        </div>

        {/* Action Buttons */}
        <div style={{ display: 'flex', gap: '8px', flexWrap: 'wrap' }}>
          <button
            className="btn-secondary"
            onClick={downloadTemplate}
            title="Download Template Format Excel"
            style={{ padding: '8px 14px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
          >
            📥 Unduh Template
          </button>

          <button
            className="btn-secondary"
            onClick={() => fileInputRef.current?.click()}
            title="Import Excel Data Siswa"
            style={{ padding: '8px 14px', background: '#f8fafc', border: '1px solid #94a3b8', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
          >
            📊 Upload Excel Siswa
          </button>

          <button
            className="btn-secondary"
            onClick={exportToExcel}
            title="Export Rekap Siswa"
            style={{ padding: '8px 14px', background: '#fff', border: '1px solid #cbd5e1', borderRadius: '8px', cursor: 'pointer', fontWeight: 600, fontSize: '0.85rem' }}
          >
            📤 Export Excel
          </button>

          <button
            className="btn-primary"
            onClick={() => {
              resetManualForm();
              setShowModal(true);
            }}
            style={{ padding: '8px 16px', borderRadius: '8px', fontWeight: 700, fontSize: '0.85rem' }}
          >
            + Tambah Siswa Manual
          </button>
        </div>
      </div>

      {/* Hidden File Input untuk Excel */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".xlsx,.xls,.csv"
        style={{ display: 'none' }}
        onChange={handleFileChange}
      />

      {/* Tabel Data Siswa */}
      <div className="user-table-container">
        {loading ? (
          <div style={{ padding: '30px', textAlign: 'center', color: '#64748b' }}>
            Memuat data akun siswa Kanvas...
          </div>
        ) : fetchError ? (
          <div style={{ padding: '24px', textAlign: 'center', color: '#b91c1c' }}>
            <p>{fetchError}</p>
            <button className="btn-secondary" onClick={fetchAccounts} style={{ marginTop: '10px' }}>
              Coba Lagi
            </button>
          </div>
        ) : paginatedAccounts.length > 0 ? (
          <table className="user-table">
            <thead>
              <tr>
                <th>Email Google (Login Kanvas)</th>
                <th>NISN</th>
                <th>Nama Siswa</th>
                <th>Sekolah & Jenjang</th>
                <th>Kelas</th>
                <th>Tipe Siswa</th>
                <th>Nama Orang Tua / Kontak</th>
                <th>Status Login</th>
                <th>Aksi</th>
              </tr>
            </thead>
            <tbody>
              {paginatedAccounts.map((acc) => {
                const primaryStudent = acc.students[0];
                return (
                  <tr key={acc.id}>
                    <td>
                      <code style={{ fontSize: '0.85rem', fontWeight: 600, color: '#0F2C59' }}>{acc.email}</code>
                    </td>
                    <td>{primaryStudent?.nisn ? <span style={{ fontWeight: 600 }}>{primaryStudent.nisn}</span> : <span style={{ color: '#94a3b8' }}>-</span>}</td>
                    <td>
                      <div>
                        <strong>{primaryStudent?.name || '-'}</strong>
                        {acc.students.length > 1 && (
                          <span style={{ marginLeft: '6px', fontSize: '0.72rem', background: '#dbeafe', color: '#1e40af', padding: '2px 6px', borderRadius: '6px', fontWeight: 700 }}>
                            +{acc.students.length - 1} Anak
                          </span>
                        )}
                      </div>
                    </td>
                    <td>
                      <div>{primaryStudent?.school || '-'}</div>
                      {primaryStudent?.level && (
                        <span className={`badge-level ${primaryStudent.level}`} style={{ fontSize: '0.72rem', marginTop: '3px', display: 'inline-block' }}>
                          {primaryStudent.level}
                        </span>
                      )}
                    </td>
                    <td>{primaryStudent?.grade || '-'}</td>
                    <td>
                      <span
                        style={{
                          fontSize: '0.75rem',
                          fontWeight: 700,
                          padding: '3px 8px',
                          borderRadius: '6px',
                          backgroundColor: primaryStudent?.studentType === 'dalam' ? '#f0fdf4' : '#eff6ff',
                          color: primaryStudent?.studentType === 'dalam' ? '#15803d' : '#1d4ed8',
                        }}
                      >
                        {primaryStudent?.studentType === 'dalam' ? 'Siswa Dalam' : 'Siswa Luar'}
                      </span>
                    </td>
                    <td>
                      <div style={{ fontSize: '0.85rem' }}>{acc.full_name}</div>
                      <div style={{ fontSize: '0.78rem', color: '#64748b' }}>{acc.phone}</div>
                    </td>
                    <td>
                      {acc.auth_user_id ? (
                        <span style={{ fontSize: '0.75rem', color: '#059669', fontWeight: 700, background: '#ecfdf5', padding: '2px 8px', borderRadius: '12px' }}>
                          ✓ Aktif Login
                        </span>
                      ) : (
                        <span style={{ fontSize: '0.75rem', color: '#94a3b8', fontStyle: 'italic' }}>
                          Belum Login
                        </span>
                      )}
                    </td>
                    <td>
                      <button
                        onClick={() => handleDeleteAccount(acc.id, acc.email)}
                        style={{
                          background: 'none',
                          border: 'none',
                          color: '#ef4444',
                          cursor: 'pointer',
                          fontWeight: 600,
                          fontSize: '0.82rem',
                        }}
                        title="Hapus Akun Siswa"
                      >
                        Hapus
                      </button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ) : (
          <div style={{ padding: '40px', textAlign: 'center', color: '#64748b' }}>
            <p style={{ fontWeight: 600 }}>Tidak ada data siswa yang cocok dengan pencarian.</p>
          </div>
        )}
      </div>

      {/* Pagination Footer */}
      {filteredAccounts.length > itemsPerPage && (
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginTop: '16px' }}>
          <span style={{ fontSize: '0.85rem', color: '#64748b' }}>
            Menampilkan {(currentPage - 1) * itemsPerPage + 1} -{' '}
            {Math.min(currentPage * itemsPerPage, filteredAccounts.length)} dari {filteredAccounts.length} akun
          </span>
          <div style={{ display: 'flex', gap: '6px' }}>
            <button
              className="btn-secondary"
              disabled={currentPage === 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              style={{ padding: '6px 12px' }}
            >
              Sebelumnya
            </button>
            <span style={{ padding: '6px 12px', fontSize: '0.85rem', fontWeight: 600 }}>
              Halaman {currentPage} dari {totalPages}
            </span>
            <button
              className="btn-secondary"
              disabled={currentPage === totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              style={{ padding: '6px 12px' }}
            >
              Selanjutnya
            </button>
          </div>
        </div>
      )}

      {/* Modal Tambah Siswa Manual */}
      {showModal && (
        <div className="modal-overlay" style={{ position: 'fixed', inset: 0, backgroundColor: 'rgba(0,0,0,0.5)', display: 'flex', alignItems: 'center', justifyContent: 'center', zIndex: 1000 }}>
          <div style={{ background: '#fff', borderRadius: '14px', width: '92%', maxWidth: '520px', padding: '24px', boxShadow: '0 20px 25px -5px rgba(0,0,0,0.2)' }}>
            <h3 style={{ margin: '0 0 16px 0', fontSize: '1.2rem', color: '#0F2C59' }}>
              + Tambah Akun Siswa Kanvas
            </h3>

            {formError && (
              <div style={{ padding: '10px', background: '#fef2f2', border: '1px solid #fecaca', color: '#b91c1c', borderRadius: '8px', fontSize: '0.85rem', marginBottom: '14px' }}>
                {formError}
              </div>
            )}

            <form onSubmit={handleSubmitManual} style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                  Email Google Siswa / Orang Tua *
                </label>
                <input
                  type="email"
                  required
                  placeholder="contoh: budi@bpkpenaburjakarta.sch.id"
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                    Nama Lengkap Siswa *
                  </label>
                  <input
                    type="text"
                    required
                    placeholder="Budi Santoso"
                    value={formStudentName}
                    onChange={(e) => setFormStudentName(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  />
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                    NISN (10 Digit, Opsional)
                  </label>
                  <input
                    type="text"
                    placeholder="0123456789"
                    value={formNisn}
                    onChange={(e) => setFormNisn(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                  Nama Sekolah *
                </label>
                <input
                  type="text"
                  required
                  placeholder="SMPK 1 PENABUR"
                  value={formSchoolName}
                  onChange={(e) => setFormSchoolName(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                />
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                    Jenjang Sekolah *
                  </label>
                  <select
                    value={formSchoolLevel}
                    onChange={(e) => setFormSchoolLevel(e.target.value as SchoolLevel)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  >
                    <option value="TK">TK</option>
                    <option value="SD">SD</option>
                    <option value="SMP">SMP</option>
                    <option value="SMA">SMA</option>
                    <option value="SMK">SMK</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                    Kelas *
                  </label>
                  <input
                    type="text"
                    placeholder="Kelas 7"
                    value={formStudentClass}
                    onChange={(e) => setFormStudentClass(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  />
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px' }}>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                    Tipe Siswa
                  </label>
                  <select
                    value={formStudentType}
                    onChange={(e) => setFormStudentType(e.target.value as 'dalam' | 'luar')}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  >
                    <option value="dalam">Siswa Dalam PENABUR</option>
                    <option value="luar">Siswa Baru dari Luar</option>
                  </select>
                </div>
                <div>
                  <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                    No. WhatsApp (Opsional)
                  </label>
                  <input
                    type="text"
                    placeholder="081234567890"
                    value={formPhone}
                    onChange={(e) => setFormPhone(e.target.value)}
                    style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                  />
                </div>
              </div>

              <div>
                <label style={{ display: 'block', fontSize: '0.82rem', fontWeight: 700, marginBottom: '4px' }}>
                  Nama Orang Tua / Wali (Opsional)
                </label>
                <input
                  type="text"
                  placeholder="Nama Orang Tua"
                  value={formParentName}
                  onChange={(e) => setFormParentName(e.target.value)}
                  style={{ width: '100%', padding: '8px 12px', borderRadius: '8px', border: '1px solid #cbd5e1' }}
                />
              </div>

              <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '10px', marginTop: '14px' }}>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => setShowModal(false)}
                  disabled={isSubmitting}
                >
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={isSubmitting}
                >
                  {isSubmitting ? 'Menyimpan...' : 'Simpan Akun'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
        </>
      )}
    </div>
  );
};

export default KanvasStudentManagement;

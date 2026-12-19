import { createContext, useContext, useState, useEffect, useCallback, type ReactNode } from 'react';
import type { User, UserRole } from '../types';
import { supabase } from '../lib/supabase';

interface AuthContextType {
  user: User | null;
  isAuthenticated: boolean;
  isMaintenanceMode: boolean;
  setMaintenanceMode: (enabled: boolean) => void;
  toggleMaintenanceMode: () => void;
  login: (username: string, password: string) => Promise<{ success: boolean; error?: string }>;
  loginWithGoogleData: (email: string, id: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  addUser: (userData: Omit<User, 'id' | 'createdAt'>) => Promise<{ success: boolean; error?: string }>;
  updateUser: (id: string, updates: Partial<Omit<User, 'id' | 'createdAt'>>) => Promise<{ success: boolean; error?: string }>;
  updateUserPassword: (id: string, newPassword: string) => Promise<{ success: boolean; error?: string }>;
  deleteUser: (id: string) => Promise<void>;
}

const AuthContext = createContext<AuthContextType | null>(null);

const AUTH_KEY = 'koperasi_auth';
const MAINTENANCE_KEY = 'synera_maintenance_mode';

// BroadcastChannel untuk sinkronisasi sesi antar-tab selama browser masih terbuka (Opsi C)
const authChannel = typeof window !== 'undefined' && 'BroadcastChannel' in window
  ? new BroadcastChannel('sinara_auth_session_channel')
  : null;

function loadAuth(): User | null {
  try {
    // 1. Baca dari sessionStorage (otomatis hilang saat browser / tab ditutup)
    const sessionRaw = sessionStorage.getItem(AUTH_KEY);
    if (sessionRaw) return JSON.parse(sessionRaw);

    // 2. Pembersihan localStorage lama agar sesi tidak tersimpan permanen
    localStorage.removeItem(AUTH_KEY);
    localStorage.removeItem('sb-fxyssksvbuxnbthfrpzy-auth-token');
  } catch {
    // corrupted
  }
  return null;
}

function loadMaintenanceMode(): boolean {
  try {
    return localStorage.getItem(MAINTENANCE_KEY) === 'true';
  } catch {
    return false;
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(() => loadAuth());
  const [isMaintenanceMode, setIsMaintenanceMode] = useState<boolean>(() => loadMaintenanceMode());

  // Simpan user ke sessionStorage (bukan localStorage) agar otomatis logout saat browser/tab ditutup
  useEffect(() => {
    if (user) {
      sessionStorage.setItem(AUTH_KEY, JSON.stringify(user));
      localStorage.removeItem(AUTH_KEY);
      localStorage.removeItem('sb-fxyssksvbuxnbthfrpzy-auth-token');
    } else {
      sessionStorage.removeItem(AUTH_KEY);
      localStorage.removeItem(AUTH_KEY);
      localStorage.removeItem('sb-fxyssksvbuxnbthfrpzy-auth-token');
    }
  }, [user]);

  // Sinkronisasi sesi antar-tab selama browser masih terbuka (termasuk JWT Supabase Auth)
  useEffect(() => {
    let isMounted = true;

    const verifyAndSyncSupabaseSession = async () => {
      const { data: { session } } = await supabase.auth.getSession();
      if (!user) {
        authChannel?.postMessage({ type: 'REQUEST_SESSION' });
        return;
      }
      // Jika state user ada di React/sessionStorage tetapi token JWT Supabase kosong (Sesi Semu / Tab Baru)
      if (!session) {
        authChannel?.postMessage({ type: 'REQUEST_SESSION' });
        setTimeout(async () => {
          if (!isMounted) return;
          const { data: { session: retrySession } } = await supabase.auth.getSession();
          if (!retrySession) {
            // Sesi JWT benar-benar sudah habis/hilang, arahkan login ulang agar data RLS tidak tampak kosong (0)
            setUser(null);
            sessionStorage.removeItem(AUTH_KEY);
          }
        }, 800);
      }
    };

    verifyAndSyncSupabaseSession();

    if (!authChannel) {
      return () => {
        isMounted = false;
      };
    }

    const handleMessage = async (event: MessageEvent) => {
      const { type, payload, tokens } = event.data || {};
      if (type === 'REQUEST_SESSION' && user) {
        const { data: { session } } = await supabase.auth.getSession();
        if (session?.access_token && session?.refresh_token) {
          authChannel.postMessage({
            type: 'RECEIVE_SESSION',
            payload: user,
            tokens: {
              access_token: session.access_token,
              refresh_token: session.refresh_token,
            },
          });
        }
      } else if (type === 'RECEIVE_SESSION' && payload) {
        if (tokens?.access_token && tokens?.refresh_token) {
          const { data: { session: currentSession } } = await supabase.auth.getSession();
          if (!currentSession) {
            await supabase.auth.setSession({
              access_token: tokens.access_token,
              refresh_token: tokens.refresh_token,
            });
          }
        }
        if (!user && isMounted) {
          setUser(payload);
        }
      } else if (type === 'LOGOUT_ALL') {
        if (isMounted) {
          setUser(null);
        }
      }
    };

    authChannel.addEventListener('message', handleMessage);
    return () => {
      isMounted = false;
      authChannel.removeEventListener('message', handleMessage);
    };
  }, [user]);

  useEffect(() => {
    localStorage.setItem(MAINTENANCE_KEY, String(isMaintenanceMode));
  }, [isMaintenanceMode]);

  // Sinkronisasi/auto-heal schoolLevel jika user adalah sekolah tetapi schoolLevel belum terisi di state/storage
  useEffect(() => {
    if (user && (user.role === 'sekolah' || user.role === 'guru_ots') && !user.schoolLevel) {
      supabase
        .from('app_users')
        .select('school_level, school_name')
        .eq('id', user.id)
        .maybeSingle()
        .then(({ data: appUserData }) => {
          if (appUserData?.school_level) {
            setUser((prev) => prev ? { ...prev, schoolLevel: appUserData.school_level.trim() } : prev);
          } else {
            supabase
              .from('school_whitelist')
              .select('*')
              .eq('email', user.username)
              .maybeSingle()
              .then(({ data: wlData }) => {
                const j = wlData?.Jenjang || wlData?.jenjang;
                if (j) {
                  const clean = typeof j === 'string' ? j.trim() : j;
                  setUser((prev) => prev ? { ...prev, schoolLevel: clean } : prev);
                }
              });
          }
        });
    }
  }, [user]);

  const setMaintenanceMode = useCallback((enabled: boolean) => {
    setIsMaintenanceMode(enabled);
  }, []);

  const toggleMaintenanceMode = useCallback(() => {
    setIsMaintenanceMode((prev) => !prev);
  }, []);

  const login = useCallback(
    async (username: string, password: string) => {
      const cleanUsername = username.trim().toLowerCase();
      const emailToUse = cleanUsername.includes('@') ? cleanUsername : `${cleanUsername}@koperasi.local`;

      // 1. Coba login resmi via Supabase Auth
      let { data: authData, error: authError } = await supabase.auth.signInWithPassword({
        email: emailToUse,
        password: password,
      });

      // Jika gagal dan user tidak mengetik domain @, coba juga dengan domain @bpkpenaburjakarta.or.id
      if (authError && !cleanUsername.includes('@')) {
        const penaburAttempt = await supabase.auth.signInWithPassword({
          email: `${cleanUsername}@bpkpenaburjakarta.or.id`,
          password: password,
        });
        if (!penaburAttempt.error && penaburAttempt.data?.user) {
          authData = penaburAttempt.data;
          authError = null;
        }
      }

      let userData: any = null;

      if (!authError && authData?.user) {
        // Berhasil login via Supabase Auth, ambil data profil dari app_users
        const { data: profile } = await supabase
          .from('app_users')
          .select('*')
          .eq('id', authData.user.id)
          .maybeSingle();

        userData = profile;

        // Auto-heal jika ID di auth.users berbeda dengan ID di app_users (dicocokkan via username)
        if (!userData) {
          const { data: profileByEmail } = await supabase
            .from('app_users')
            .select('*')
            .or(`username.ilike.${cleanUsername},username.ilike.${emailToUse},username.ilike.${cleanUsername}@bpkpenaburjakarta.or.id`)
            .maybeSingle();

          userData = profileByEmail;
        }
      }

      if (!userData) {
        await supabase.auth.signOut();
        return { success: false, error: 'Username atau password salah' };
      }

      if (isMaintenanceMode && userData.role !== 'admin') {
        await supabase.auth.signOut();
        return {
          success: false,
          error:
            'Sistem sedang dalam Mode Pemeliharaan (Maintenance Mode). Akses untuk akun Karyawan dan Sekolah ditutup sementara oleh Administrator.',
        };
      }

      const loggedInUser: User = {
        id: userData.id,
        username: userData.username,
        password: '',
        name: userData.name,
        role: userData.role as UserRole,
        schoolName: userData.school_name,
        schoolLevel: userData.school_level,
        createdAt: userData.created_at,
      };

      setUser(loggedInUser);
      authChannel?.postMessage({
        type: 'RECEIVE_SESSION',
        payload: loggedInUser,
        tokens: authData?.session
          ? {
              access_token: authData.session.access_token,
              refresh_token: authData.session.refresh_token,
            }
          : undefined,
      });
      return { success: true };
    },
    [isMaintenanceMode]
  );

  const loginWithGoogleData = useCallback(
    async (email: string, id: string) => {
      const cleanEmail = email.trim().toLowerCase();
      // 1. Cek di school_whitelist
      let { data: wlData } = await supabase
        .from('school_whitelist')
        .select('*')
        .ilike('email', cleanEmail)
        .maybeSingle();

      let targetSchoolName = wlData?.nama_sekolah || wlData?.Nama_Sekolah;
      let targetJenjang = wlData?.Jenjang || wlData?.jenjang;

      // 2. Jika tidak ada di school_whitelist, cek juga di app_users
      if (!wlData) {
        const { data: appUser } = await supabase
          .from('app_users')
          .select('*')
          .ilike('username', cleanEmail)
          .maybeSingle();

        if (appUser && (appUser.role === 'sekolah' || appUser.role === 'guru_ots')) {
          targetSchoolName = appUser.school_name || appUser.name;
          targetJenjang = appUser.school_level;
          wlData = { email: cleanEmail, nama_sekolah: targetSchoolName, Jenjang: targetJenjang } as any;
        }
      }

      if (!wlData) {
        await supabase.auth.signOut();
        return { success: false, error: 'Email Anda tidak terdaftar sebagai akun Sekolah.' };
      }

      if (isMaintenanceMode) {
        await supabase.auth.signOut();
        return {
          success: false,
          error: 'Sistem sedang dalam Mode Pemeliharaan. Akses ditutup sementara.',
        };
      }

      let effectiveUserId = id;

      // Ambil nama & jenjang sekolah dari whitelist atau app_users
      const cleanJenjang = typeof targetJenjang === 'string' ? targetJenjang.trim() : targetJenjang;
      const cleanSchoolName = (targetSchoolName || cleanEmail.split('@')[0] || '-').trim();

      try {
        // Cek apakah akun sudah terdaftar di app_users berdasarkan ID atau email
        const { data: existingAppUser } = await supabase
          .from('app_users')
          .select('*')
          .or(`id.eq.${id},username.eq.${email}`)
          .maybeSingle();

        const finalJenjang = cleanJenjang || existingAppUser?.school_level?.trim() || 'SMP';
        const finalSchoolName = cleanSchoolName || existingAppUser?.school_name?.trim() || '-';

        if (existingAppUser) {
          effectiveUserId = existingAppUser.id;
          const { error: updErr } = await supabase
            .from('app_users')
            .update({
              name: finalSchoolName,
              school_name: finalSchoolName,
              school_level: finalJenjang,
              auth_user_id: id,
            })
            .eq('id', existingAppUser.id);
          if (updErr && updErr.message?.toLowerCase().includes('auth_user_id')) {
            await supabase
              .from('app_users')
              .update({
                name: finalSchoolName,
                school_name: finalSchoolName,
                school_level: finalJenjang,
              })
              .eq('id', existingAppUser.id);
          }
        } else {
          // Buat akun baru di app_users
          const { data: insertedUser, error: insertErr } = await supabase
            .from('app_users')
            .insert([{
              id: id,
              auth_user_id: id,
              username: email,
              name: finalSchoolName,
              role: 'sekolah',
              school_name: finalSchoolName,
              school_level: finalJenjang,
            }])
            .select()
            .single();

          if (!insertErr && insertedUser) {
            effectiveUserId = insertedUser.id;
          } else if (insertErr) {
            console.warn('Sync app_users with Auth ID warning, retrying without explicit ID:', insertErr.message);
            const { data: retryUser } = await supabase
              .from('app_users')
              .insert([{
                username: email,
                name: finalSchoolName,
                role: 'sekolah',
                school_name: finalSchoolName,
                school_level: finalJenjang,
              }])
              .select()
              .single();

            if (retryUser) {
              effectiveUserId = retryUser.id;
            }
          }
        }
      } catch (syncErr) {
        console.error('Error syncing Google user to app_users:', syncErr);
      }

      const loggedInUser: User = {
        id: effectiveUserId,
        username: email,
        password: '',
        name: cleanSchoolName,
        role: 'sekolah',
        schoolName: cleanSchoolName, 
        schoolLevel: cleanJenjang || 'SMP',
        createdAt: new Date().toISOString(),
      };

      const { data: { session: gSession } } = await supabase.auth.getSession();
      setUser(loggedInUser);
      authChannel?.postMessage({
        type: 'RECEIVE_SESSION',
        payload: loggedInUser,
        tokens: gSession
          ? {
              access_token: gSession.access_token,
              refresh_token: gSession.refresh_token,
            }
          : undefined,
      });
      return { success: true };
    },
    [isMaintenanceMode]
  );

  const logout = useCallback(async () => {
    setUser(null);
    try {
      sessionStorage.removeItem(AUTH_KEY);
      localStorage.removeItem(AUTH_KEY);
      localStorage.removeItem('sb-fxyssksvbuxnbthfrpzy-auth-token');
      sessionStorage.removeItem('suppressed_notifications');
      authChannel?.postMessage({ type: 'LOGOUT_ALL' });
    } catch {}
    await supabase.auth.signOut();
  }, []);

  const addUser = useCallback(async (userData: Omit<User, 'id' | 'createdAt'>) => {
    const cleanUser = userData.username.trim().toLowerCase();
    const emailToUse = cleanUser.includes('@') ? cleanUser : `${cleanUser}@koperasi.local`;

    // 1. Coba melalui RPC admin_create_user
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc('admin_create_user', {
        p_email: emailToUse,
        p_password: userData.password,
        p_name: userData.name.trim(),
        p_role: userData.role,
        p_school_name: userData.schoolName?.trim() || '',
        p_school_level: userData.schoolLevel?.trim() || '',
        p_username: cleanUser,
      });

      if (!rpcError && rpcData?.success) {
        return { success: true };
      }
      if (rpcError) {
        console.warn('RPC admin_create_user error:', rpcError);
        return { success: false, error: rpcError.message };
      }
      if (rpcData && !rpcData.success) {
        return { success: false, error: rpcData.error || 'Gagal membuat pengguna' };
      }
    } catch (e: any) {
      console.warn('RPC admin_create_user exception:', e);
      return { success: false, error: e?.message || 'Gagal membuat pengguna' };
    }

    return { success: true };
  }, []);

  const updateUserPassword = useCallback(async (id: string, newPassword: string) => {
    // 1. Coba melalui RPC admin_reset_password
    try {
      const { data: rpcData, error: rpcError } = await supabase.rpc('admin_reset_password', {
        p_user_id: id,
        p_new_password: newPassword,
      });

      if (!rpcError && rpcData?.success) {
        return { success: true };
      }
      if (rpcError) {
        return { success: false, error: rpcError.message };
      }
      if (rpcData && !rpcData.success) {
        return { success: false, error: rpcData.error || 'Gagal mengubah password' };
      }
    } catch (e: any) {
      return { success: false, error: e?.message || 'Gagal mengubah password' };
    }

    return { success: true };
  }, []);

  const updateUser = useCallback(async (id: string, updates: Partial<Omit<User, 'id' | 'createdAt'>>) => {
    const dbUpdates: any = {};
    if (updates.username !== undefined) dbUpdates.username = updates.username;
    if (updates.name !== undefined) dbUpdates.name = updates.name;
    if (updates.role !== undefined) dbUpdates.role = updates.role;
    
    if (updates.role === 'sekolah' || updates.role === 'guru_ots' || updates.role === 'koordinator_jenjang') {
      if (updates.schoolName !== undefined) dbUpdates.school_name = updates.schoolName;
      if (updates.schoolLevel !== undefined) dbUpdates.school_level = updates.schoolLevel;
    } else if (updates.role) {
      dbUpdates.school_name = null;
      dbUpdates.school_level = null;
    }

    const { error } = await supabase
      .from('app_users')
      .update(dbUpdates)
      .eq('id', id);
      
    if (error) {
      if (error.code === '23505') { 
        return { success: false, error: 'Username sudah digunakan' };
      }
      return { success: false, error: error.message };
    }
    
    return { success: true };
  }, []);

  const deleteUser = useCallback(async (id: string) => {
    const { data: rpcData, error: rpcError } = await supabase.rpc('admin_delete_user', {
      p_user_id: id,
    });

    if (rpcError) {
      throw new Error(rpcError.message);
    }
    if (rpcData && !rpcData.success) {
      throw new Error(rpcData.error || 'Gagal menghapus pengguna');
    }
  }, []);
  return (
    <AuthContext.Provider
      value={{
        user,
        isAuthenticated: !!user,
        isMaintenanceMode,
        setMaintenanceMode,
        toggleMaintenanceMode,
        login,
        loginWithGoogleData,
        logout,
        addUser,
        updateUser,
        updateUserPassword,
        deleteUser,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextType {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

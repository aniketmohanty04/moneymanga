
import { useEffect } from 'react';
import { useAppAuth } from '../auth/useAppAuth';
import { useSupabase } from '../lib/supabase';

export default function UserProfileSync() {
  const auth = useAppAuth();
  const { supabase } = useSupabase();

  useEffect(() => {
    if (
      !auth.isClerkLoaded ||
      !auth.isClerkConfigured ||
      !auth.isSignedIn ||
      !auth.userId
    ) {
      return;
    }

    let cancelled = false;

    async function syncProfile() {
      const { error } = await supabase
        .from('user_profiles')
        .upsert(
          {
            clerk_user_id: auth.userId!,
            email: auth.email || null,
            display_name: auth.displayName || null,
            updated_at: new Date().toISOString(),
          },
          {
            onConflict: 'clerk_user_id',
          }
        );

      if (cancelled) return;

      if (error) {
        console.error('Profile synchronization failed:', error);
      } else {
        console.log('Student profile synchronized successfully.');
      }
    }

    syncProfile();

    return () => {
      cancelled = true;
    };
  }, [
    auth.isClerkLoaded,
    auth.isClerkConfigured,
    auth.isSignedIn,
    auth.userId,
    auth.email,
    auth.displayName,
    supabase,
  ]);

  return null;
}


import { createClient } from '@supabase/supabase-js';
import { useMemo } from 'react';
import { useAppAuth } from '../auth/useAppAuth';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

export function useSupabase() {
  const { isSignedIn, getToken, isClerkLoaded } = useAppAuth();

  const supabase = useMemo(() => {
    if (!supabaseUrl || !supabasePublishableKey) {
      throw new Error('Missing Supabase environment variables');
    }

    return createClient(supabaseUrl, supabasePublishableKey, {
      accessToken: async () => {
        if (!isSignedIn) return null;
        return getToken();
      },
    });
  }, [isSignedIn, getToken]);

  return {
    supabase,
    isSignedIn,
    isLoaded: isClerkLoaded,
  };
}

import { createClient } from '@supabase/supabase-js';

let cachedClient = null;

export function getSupabaseClient() {
    if (cachedClient) {
        return cachedClient;
    }

    const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const supabaseKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    if (!supabaseUrl || !supabaseKey) {
        throw new Error('Missing Supabase environment variables');
    }

    cachedClient = createClient(supabaseUrl, supabaseKey, {
        auth: {
            persistSession: false
        },
        db: {
            schema: 'public'
        },
        global: {
            headers: {
                'Prefer': 'return=representation'
            }
        }
    });

    return cachedClient;
}

export const supabase = new Proxy(
    {},
    {
        get(_target, prop) {
            return getSupabaseClient()[prop];
        }
    }
);

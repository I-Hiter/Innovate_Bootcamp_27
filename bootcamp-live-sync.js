(() => {
  "use strict";

  const EVENT_ID = "bootcamp-27";
  const REFEREE_TABLE = "bootcamp_referee_state";
  const RESULTS_TABLE = "bootcamp_live_results";

  async function connect({ projectUrl, publishableKey }) {
    const url = new URL(projectUrl);
    if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash
      || url.pathname !== "/" || !/^sb_publishable_[A-Za-z0-9_-]+$/.test(publishableKey)) {
      throw new Error("Invalid public Supabase configuration");
    }
    const { createClient } = await import("https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.120.0/+esm");
    const client = createClient(url.origin, publishableKey);
    const columns = "revision,state";

    async function read() {
      const { data: { session }, error: sessionError } = await client.auth.getSession();
      if (sessionError) throw sessionError;
      if (session) {
        const { data, error } = await client.from(REFEREE_TABLE).select(columns).eq("id", EVENT_ID).maybeSingle();
        if (error) throw error;
        if (data) return { ...data, referee: true };
      }
      const { data, error } = await client.from(RESULTS_TABLE).select(columns).eq("id", EVENT_ID).single();
      if (error) throw error;
      return { ...data, referee: false };
    }

    async function save(state, revision) {
      const { data, error } = await client.from(REFEREE_TABLE).update({ state })
        .eq("id", EVENT_ID).eq("revision", revision).select(columns).maybeSingle();
      if (error) throw error;
      return data ? { ...data, referee: true } : null;
    }

    async function signIn(email, password) {
      const { error } = await client.auth.signInWithPassword({ email, password });
      if (error) throw error;
    }

    async function signOut() {
      const { error } = await client.auth.signOut({ scope: "local" });
      if (error) throw error;
    }

    function watch(refresh) {
      client.auth.onAuthStateChange(() => setTimeout(refresh, 0));
      client.channel("bootcamp-live-results")
        .on("postgres_changes", {
          event: "UPDATE", schema: "public", table: RESULTS_TABLE, filter: `id=eq.${EVENT_ID}`,
        }, refresh)
        .subscribe(status => {
          if (status === "SUBSCRIBED") refresh();
        });
    }

    return { read, save, signIn, signOut, watch };
  }

  window.BootcampLiveSync = Object.freeze({ connect });
})();

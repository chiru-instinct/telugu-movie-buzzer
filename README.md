# Telugu Movie Buzzer

Online for 1 to 6 players (each on their own device) "guess the movie" buzzer quiz with Telugu films, powered by TMDB data. Rooms and first-buzz decisions live in api/room.js (Vercel function + Upstash Redis, env vars KV_REST_API_URL / KV_REST_API_TOKEN).

- Share the lobby link with up to five friends, or start solo. New players join before the host starts.
- 4 actor photos appear; first player to buzz (button or Space / B) types the movie name.
- Typed answers get autosuggest from a static list of 1000+ Telugu movie titles (titles.js).
- Wrong answer locks that player; the remaining players can buzz. First to N points wins with confetti.

Data: questions.js and titles.js are static snapshots generated once with a TMDB API key
(gen.mjs / gen-titles.mjs). The key is never in the repo or the site. Regenerate to refresh.

This product uses the TMDB API but is not endorsed or certified by TMDB.

Online mode: a typed answer is correct if it is the stored movie, or any movie whose TMDB cast contains all 4 shown actors (server-side check, key in the TMDB_API_KEY env var, never in the repo).

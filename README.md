# Telugu Movie Buzzer

Two-player "guess the movie" buzzer quiz with Telugu films, powered by TMDB data.

- 4 actor photos appear; first player to buzz (buttons or keys A / L) types the movie name.
- Typed answers get autosuggest from a static list of 1000+ Telugu movie titles (titles.js).
- Wrong answer locks that player; the other can buzz. First to N points wins with confetti.

Data: questions.js and titles.js are static snapshots generated once with a TMDB API key
(gen.mjs / gen-titles.mjs). The key is never in the repo or the site. Regenerate to refresh.

This product uses the TMDB API but is not endorsed or certified by TMDB.

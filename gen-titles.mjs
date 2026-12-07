// Generate titles.js: a large static list of Telugu movie titles from TMDB for autosuggest.
// Reads the API key from the file path in env TMDB_KEY_FILE. Never prints the key.
import { readFileSync, writeFileSync } from 'fs';

const key = readFileSync(process.env.TMDB_KEY_FILE, 'utf8').trim();
const seen = new Map(); // normalized title -> {t, y, p}

async function fetchJson(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error('HTTP ' + r.status + ' for ' + url.replace(key, 'KEY'));
  return r.json();
}

// Popular films first (votes), then broad catalog by popularity.
const sorts = [
  'vote_count.desc&vote_count.gte=20',
  'popularity.desc&vote_count.gte=3',
];
for (const sort of sorts) {
  for (let page = 1; page <= 60; page++) {
    const url = `https://api.themoviedb.org/3/discover/movie?api_key=${key}&with_original_language=te&sort_by=${sort}&page=${page}`;
    const d = await fetchJson(url);
    for (const m of d.results || []) {
      if (!m.title) continue;
      const norm = m.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
      if (!norm || seen.has(norm)) continue;
      seen.set(norm, { t: m.title, y: (m.release_date || '').slice(0, 4), p: m.popularity || 0, v: m.vote_count || 0 });
    }
    if (page >= (d.total_pages || 1)) break;
    await new Promise(r => setTimeout(r, 120));
  }
}

// Ensure every question film is in the list.
const QUESTIONS = JSON.parse(readFileSync(new URL('./questions.js', import.meta.url), 'utf8').replace(/^window\.QUESTIONS=/, '').replace(/;\s*$/, ''));
for (const q of QUESTIONS) {
  const norm = q.title.toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
  if (!seen.has(norm)) seen.set(norm, { t: q.title, y: q.year, p: 9999, v: q.votes || 0 });
}

const list = [...seen.values()].sort((a, b) => (b.v - a.v) || (b.p - a.p)).map(({ t, y }) => ({ t, y }));
writeFileSync('titles.js', 'window.TITLES=' + JSON.stringify(list) + ';\n');
console.log('titles:', list.length);
console.log('sample:', list.slice(0, 5).map(x => x.t).join(' | '));

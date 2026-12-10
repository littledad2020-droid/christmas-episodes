/* ======================================================================
   catalog.js - the list as a Stremio row ("catalog")
   ----------------------------------------------------------------------
   manifest.json makes this site a Stremio/Nuvio add-on. Stremio reads the
   row from catalog/Christmas/xmas.json, in list order:
     - an episode points at its one-episode "show" in meta/series/xmas-....json,
       so clicking it opens exactly that episode
     - a movie, special or short points at its IMDb id, which Stremio already knows
   shared.js rebuilds the file after every save, so the row follows the page.
   ====================================================================== */
const CATALOG_FILE = 'catalog/Christmas/xmas.json';
function catalogText(t) {   // t: { head, rows } as parsed from episodes.csv
  const rows = [...t.rows].sort((a, b) => (+a.Position || 1e9) - (+b.Position || 1e9));
  const metas = rows.map(r => {
    const show = r.ShowConst, s = r.StremioSeason || r.Season, e = r.StremioEpisode || r.Episode;
    const episode = /^tt\d+$/.test(show || '') && /^\d+$/.test(s || '') && /^\d+$/.test(e || '');
    if (!episode && !/^tt\d+$/.test(r.Const)) return null;   // nothing Stremio could open
    const title = r.Title || r.Const;
    return {
      id: episode ? `xmas-${show}-${s}-${e}` : r.Const,
      type: episode ? 'series' : 'movie',
      name: !episode || title.includes(r.Show) ? title : `${r.Show}: ${title}`,
      poster: `https://images.metahub.space/poster/medium/${episode ? show : r.Const}/img`,   // the show's poster for an episode
      releaseInfo: r.Year || undefined   // descriptions come from the title's own page in Stremio, keeping this file small
    };
  }).filter(Boolean);
  return JSON.stringify({ metas }) + '\n';
}

// Inline logos need unique gradient and clip-path IDs, even when they share a breed.
(() => {
  const SPARKLES = '<g class="dh-sparkle" fill="var(--accent)">'
    + '<path d="M18 22 l2.5 6 6 2.5 -6 2.5 -2.5 6 -2.5 -6 -6 -2.5 6 -2.5 Z"/>'
    + '<path d="M103 18 l2 4.5 4.5 2 -4.5 2 -2 4.5 -2 -4.5 -4.5 -2 4.5 -2 Z"/>'
    + '</g>';

  const OPEN_SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 120" aria-hidden="true">';

  const TEMPLATES = Object.freeze({
    golden: uid => `${OPEN_SVG}`
      + `<defs>`
      + `<linearGradient id="${uid}-fur" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#f7cf7c"/><stop offset="55%" stop-color="#e4a64c"/><stop offset="100%" stop-color="#c98431"/>`
      + `</linearGradient>`
      + `<linearGradient id="${uid}-ear" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#cf8a35"/><stop offset="100%" stop-color="#a6641f"/>`
      + `</linearGradient>`
      + `<radialGradient id="${uid}-muzzle" cx="50%" cy="40%" r="60%">`
      + `<stop offset="0%" stop-color="#fff0cc"/><stop offset="100%" stop-color="#f0c77c"/>`
      + `</radialGradient>`
      + `</defs>`
      + SPARKLES
      + `<g class="dh-head">`
      + `<path d="M32 95 Q60 113 88 95 L82 108 Q60 116 38 108 Z" fill="#f2c97d"/>`
      + `<path d="M36 96 Q60 108 84 96" stroke="#3d6e42" stroke-width="7.5" fill="none" stroke-linecap="round"/>`
      + `<circle cx="60" cy="105.5" r="5" fill="#f3c653" stroke="#9e6d18" stroke-width="1.4"/>`
      + `<g class="dh-ear-l">`
      + `<path d="M34 38 C16 42 10 66 15 84 C18 93 28 94 33 84 C37 76 38 56 38 42 Z" fill="url(#${uid}-ear)"/>`
      + `<path d="M27 48 C19 56 17 70 21 82" stroke="#f0b965" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".45"/>`
      + `</g>`
      + `<g class="dh-ear-r">`
      + `<path d="M86 38 C104 42 110 66 105 84 C102 93 92 94 87 84 C83 76 82 56 82 42 Z" fill="url(#${uid}-ear)"/>`
      + `<path d="M93 48 C101 56 103 70 99 82" stroke="#f0b965" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".45"/>`
      + `</g>`
      + `<path d="M60 20 C79 20 92 33 93 52 C96 60 95 72 88 80 C82 91 72 97 60 97 C48 97 38 91 32 80 C25 72 24 60 27 52 C28 33 41 20 60 20 Z" fill="url(#${uid}-fur)"/>`
      + `<ellipse cx="60" cy="36" rx="20" ry="11" fill="#fde3a7" opacity=".48"/>`
      + `<path d="M40 48 Q47 44 53 48" stroke="#b97524" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".55"/>`
      + `<path d="M67 48 Q73 44 80 48" stroke="#b97524" stroke-width="2.2" fill="none" stroke-linecap="round" opacity=".55"/>`
      + `<g class="dh-snout">`
      + `<path d="M39 71 C39 60 48 56 60 56 C72 56 81 60 81 71 C81 84 72 92 60 92 C48 92 39 84 39 71 Z" fill="url(#${uid}-muzzle)"/>`
      + `<path class="dh-blep" d="M53.5 83 C53.5 94 66.5 94 66.5 83 Z" fill="#f27d92" stroke="#c65369" stroke-width="1.3"/>`
      + `<line class="dh-blep" x1="60" y1="84" x2="60" y2="90" stroke="#c65369" stroke-width="1.1"/>`
      + `<path d="M51 67 C51 63.5 55 62 60 62 C65 62 69 63.5 69 67 C69 71.5 64.5 74.5 60 74.5 C55.5 74.5 51 71.5 51 67 Z" fill="#2b1c12"/>`
      + `<ellipse cx="57" cy="65.5" rx="3.5" ry="1.6" fill="#6b5140" opacity=".65"/>`
      + `<path d="M60 74.5 L60 79.5 M49 78.5 Q54.5 84.5 60 79.5 Q65.5 84.5 71 78.5" stroke="#3a2518" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `</g>`
      + `<g class="dh-eyes-open">`
      + `<ellipse cx="45.5" cy="56" rx="5.3" ry="5.6" fill="#2d1a0e"/>`
      + `<circle cx="45.5" cy="56.5" r="3.4" fill="#5b3317"/>`
      + `<circle cx="45.5" cy="56" r="2.2" fill="#170c06"/>`
      + `<circle cx="43.8" cy="53.8" r="1.7" fill="#fff"/>`
      + `<circle cx="47.4" cy="57.8" r=".8" fill="#fff" opacity=".8"/>`
      + `<ellipse cx="74.5" cy="56" rx="5.3" ry="5.6" fill="#2d1a0e"/>`
      + `<circle cx="74.5" cy="56.5" r="3.4" fill="#5b3317"/>`
      + `<circle cx="74.5" cy="56" r="2.2" fill="#170c06"/>`
      + `<circle cx="72.8" cy="53.8" r="1.7" fill="#fff"/>`
      + `<circle cx="76.4" cy="57.8" r=".8" fill="#fff" opacity=".8"/>`
      + `</g>`
      + `<g class="dh-eyes-happy" stroke="#2d1a0e" stroke-width="3" fill="none" stroke-linecap="round">`
      + `<path d="M39.5 57.5 Q45.5 50.5 51.5 57.5"/>`
      + `<path d="M68.5 57.5 Q74.5 50.5 80.5 57.5"/>`
      + `</g>`
      + `</g></svg>`,

    aussie: uid => `${OPEN_SVG}`
      + `<defs>`
      + `<linearGradient id="${uid}-merle" x1="0" y1="0" x2="1" y2="1">`
      + `<stop offset="0%" stop-color="#9aa7b8"/><stop offset="50%" stop-color="#768499"/><stop offset="100%" stop-color="#586478"/>`
      + `</linearGradient>`
      + `<linearGradient id="${uid}-tan" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#de8b4a"/><stop offset="100%" stop-color="#b56327"/>`
      + `</linearGradient>`
      + `<clipPath id="${uid}-faceclip">`
      + `<path d="M60 22 C79 22 92 34 93 52 C97 62 94 74 87 82 C80 92 71 97 60 97 C49 97 40 92 33 82 C26 74 23 62 27 52 C28 34 41 22 60 22 Z"/>`
      + `</clipPath>`
      + `</defs>`
      + SPARKLES
      + `<g class="dh-head">`
      + `<path d="M27 89 C37 109 83 109 93 89 L86 106 C71 114 49 114 34 106 Z" fill="#f3f6fb"/>`
      + `<path d="M38 96 Q60 107 82 96" stroke="#c86b32" stroke-width="6.5" fill="none" stroke-linecap="round"/>`
      + `<g class="dh-ear-l">`
      + `<path d="M37 33 L19 22 C13 28 12 46 21 59 L35 50 Z" fill="#2c3340"/>`
      + `<path d="M35 35 L19 24 C17 31 18 42 24 51 Z" fill="#7c8a9e" opacity=".65"/>`
      + `<circle cx="24" cy="40" r="3.5" fill="#1e242e"/>`
      + `</g>`
      + `<g class="dh-ear-r">`
      + `<path d="M83 33 L101 22 C107 28 108 46 99 59 L85 50 Z" fill="#2c3340"/>`
      + `<path d="M85 35 L101 24 C103 31 102 42 96 51 Z" fill="#8b99ad" opacity=".65"/>`
      + `<circle cx="96" cy="36" r="4.2" fill="#1e242e"/>`
      + `<circle cx="92" cy="48" r="2.8" fill="#1e242e"/>`
      + `</g>`
      + `<path d="M60 22 C79 22 92 34 93 52 C97 62 94 74 87 82 C80 92 71 97 60 97 C49 97 40 92 33 82 C26 74 23 62 27 52 C28 34 41 22 60 22 Z" fill="url(#${uid}-merle)"/>`
      + `<g clip-path="url(#${uid}-faceclip)">`
      + `<path d="M22 28 C34 22 48 28 50 48 C48 64 34 66 24 58 Z" fill="#252c38"/>`
      + `<ellipse cx="77" cy="36" rx="13" ry="11" fill="#2b3342"/>`
      + `<circle cx="85" cy="54" r="7" fill="#252c38"/>`
      + `<circle cx="71" cy="47" r="4.2" fill="#252c38"/>`
      + `<circle cx="46" cy="30" r="5" fill="#bcc8d9" opacity=".6"/>`
      + `<circle cx="84" cy="31" r="4" fill="#bcc8d9" opacity=".55"/>`
      + `<ellipse cx="45" cy="46.5" rx="6.5" ry="3.8" fill="url(#${uid}-tan)" transform="rotate(-12 45 46.5)"/>`
      + `<ellipse cx="75" cy="46.5" rx="6.5" ry="3.8" fill="url(#${uid}-tan)" transform="rotate(12 75 46.5)"/>`
      + `<ellipse cx="36" cy="70" rx="11" ry="9" fill="url(#${uid}-tan)"/>`
      + `<ellipse cx="84" cy="70" rx="11" ry="9" fill="url(#${uid}-tan)"/>`
      + `<path d="M55 21 L65 21 L66 56 C75 58 80 65 80 74 C80 86 71 94 60 94 C49 94 40 86 40 74 C40 65 45 58 54 56 Z" fill="#f5f8fc"/>`
      + `</g>`
      + `<g class="dh-snout">`
      + `<path class="dh-blep" d="M54 83 C54 93 66 93 66 83 Z" fill="#f48195" stroke="#c45066" stroke-width="1.3"/>`
      + `<path d="M51.5 67.5 C51.5 64 55.5 62.5 60 62.5 C64.5 62.5 68.5 64 68.5 67.5 C68.5 72 64.5 74.5 60 74.5 C55.5 74.5 51.5 72 51.5 67.5 Z" fill="#242730"/>`
      + `<ellipse cx="57" cy="66" rx="2.6" ry="1.4" fill="#d48c94" opacity=".55"/>`
      + `<path d="M60 74.5 L60 79.5 M50 78.5 Q55 84 60 79.5 Q65 84 70 78.5" stroke="#282d38" stroke-width="2.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `</g>`
      + `<g class="dh-eyes-open">`
      + `<circle cx="45.5" cy="56.5" r="5.5" fill="#1e2430"/>`
      + `<circle cx="45.5" cy="56.5" r="4" fill="#63c5ff"/>`
      + `<circle cx="45.5" cy="56.5" r="2.1" fill="#101824"/>`
      + `<circle cx="43.8" cy="54.3" r="1.6" fill="#fff"/>`
      + `<circle cx="74.5" cy="56.5" r="5.5" fill="#1e2430"/>`
      + `<circle cx="74.5" cy="56.5" r="4" fill="#b86c28"/>`
      + `<circle cx="74.5" cy="56.5" r="2.1" fill="#170e07"/>`
      + `<circle cx="72.8" cy="54.3" r="1.6" fill="#fff"/>`
      + `</g>`
      + `<g class="dh-eyes-happy" stroke="#1e2430" stroke-width="3" fill="none" stroke-linecap="round">`
      + `<path d="M39.5 57.5 Q45.5 50.5 51.5 57.5"/>`
      + `<path d="M68.5 57.5 Q74.5 50.5 80.5 57.5"/>`
      + `</g>`
      + `</g></svg>`,

    pug: uid => `${OPEN_SVG}`
      + `<defs>`
      + `<radialGradient id="${uid}-fawn" cx="50%" cy="38%" r="62%">`
      + `<stop offset="0%" stop-color="#efd8b6"/><stop offset="65%" stop-color="#d8b487"/><stop offset="100%" stop-color="#ba9062"/>`
      + `</radialGradient>`
      + `<linearGradient id="${uid}-mask" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#45362e"/><stop offset="100%" stop-color="#271d18"/>`
      + `</linearGradient>`
      + `</defs>`
      + SPARKLES
      + `<g class="dh-head">`
      + `<ellipse cx="60" cy="97" rx="34" ry="13" fill="#c79e6e"/>`
      + `<path d="M34 94 Q60 104 86 94" stroke="#9e764a" stroke-width="2" fill="none" opacity=".55"/>`
      + `<g class="dh-ear-l"><path d="M36 33 C20 32 14 48 21 60 C27 64 35 55 37 44 Z" fill="url(#${uid}-mask)"/></g>`
      + `<g class="dh-ear-r"><path d="M84 33 C100 32 106 48 99 60 C93 64 85 55 83 44 Z" fill="url(#${uid}-mask)"/></g>`
      + `<ellipse cx="60" cy="59" rx="36.5" ry="33.5" fill="url(#${uid}-fawn)"/>`
      + `<path d="M46 35 Q60 30 74 35" stroke="#8a6540" stroke-width="2.3" fill="none" stroke-linecap="round" opacity=".68"/>`
      + `<path d="M43 41 Q60 36 77 41" stroke="#8a6540" stroke-width="2.1" fill="none" stroke-linecap="round" opacity=".62"/>`
      + `<path d="M51 46 Q60 43.5 69 46" stroke="#8a6540" stroke-width="1.8" fill="none" stroke-linecap="round" opacity=".55"/>`
      + `<circle cx="31" cy="70" r="2.2" fill="#3a2c25" opacity=".7"/>`
      + `<circle cx="89" cy="70" r="2.2" fill="#3a2c25" opacity=".7"/>`
      + `<g class="dh-snout">`
      + `<ellipse cx="42" cy="58" rx="11.5" ry="10.5" fill="#3b2d26" opacity=".88"/>`
      + `<ellipse cx="78" cy="58" rx="11.5" ry="10.5" fill="#3b2d26" opacity=".88"/>`
      + `<path d="M36 69 C36 58 46 53 60 53 C74 53 84 58 84 69 C84 82 74 87 60 85 C46 87 36 82 36 69 Z" fill="url(#${uid}-mask)"/>`
      + `<path d="M49 58 Q60 54 71 58" stroke="#695346" stroke-width="2" fill="none" stroke-linecap="round" opacity=".65"/>`
      + `<path class="dh-blep" d="M54 77 C54 88 66 88 66 77 Z" fill="#f58399" stroke="#be4e64" stroke-width="1.3"/>`
      + `<ellipse cx="60" cy="64.5" rx="8.5" ry="5.5" fill="#18120f"/>`
      + `<ellipse cx="57" cy="63" rx="2.6" ry="1.2" fill="#59473e" opacity=".7"/>`
      + `<path d="M60 70 L60 74.5 M47 75.5 Q53.5 81 60 74.5 Q66.5 81 73 75.5" stroke="#c8a882" stroke-width="2.1" fill="none" stroke-linecap="round" opacity=".82"/>`
      + `</g>`
      + `<g class="dh-eyes-open">`
      + `<circle cx="42" cy="57.5" r="7.4" fill="#19120e"/>`
      + `<circle cx="42" cy="58" r="5" fill="#3e2415"/>`
      + `<circle cx="42" cy="57.5" r="3.4" fill="#0f0a08"/>`
      + `<circle cx="39.5" cy="54.8" r="2.4" fill="#fff"/>`
      + `<circle cx="44.8" cy="59.8" r="1.1" fill="#fff" opacity=".85"/>`
      + `<circle cx="78" cy="57.5" r="7.4" fill="#19120e"/>`
      + `<circle cx="78" cy="58" r="5" fill="#3e2415"/>`
      + `<circle cx="78" cy="57.5" r="3.4" fill="#0f0a08"/>`
      + `<circle cx="75.5" cy="54.8" r="2.4" fill="#fff"/>`
      + `<circle cx="80.8" cy="59.8" r="1.1" fill="#fff" opacity=".85"/>`
      + `</g>`
      + `<g class="dh-eyes-happy" stroke="#f0d9b8" stroke-width="3" fill="none" stroke-linecap="round">`
      + `<path d="M35.5 58.5 Q42 51 48.5 58.5"/>`
      + `<path d="M71.5 58.5 Q78 51 84.5 58.5"/>`
      + `</g>`
      + `</g></svg>`,

    shiba: uid => `${OPEN_SVG}`
      + `<defs>`
      + `<linearGradient id="${uid}-fox" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#f29f4d"/><stop offset="60%" stop-color="#dd7f2f"/><stop offset="100%" stop-color="#be621e"/>`
      + `</linearGradient>`
      + `</defs>`
      + SPARKLES
      + `<g class="dh-head">`
      + `<path d="M32 92 Q60 112 88 92 L82 108 Q60 115 38 108 Z" fill="#fff2de"/>`
      + `<path d="M35 94 Q60 105 85 94 L60 112 Z" fill="#cf3d3d"/>`
      + `<path d="M44 98 Q60 104 76 98" stroke="#f7d6c6" stroke-width="1.5" fill="none" opacity=".55"/>`
      + `<g class="dh-ear-l">`
      + `<path d="M29 50 L21 15 C20 11 25 10 30 14 L50 32 Z" fill="#cf7227"/>`
      + `<path d="M31 44 L26 21 L44 33 Z" fill="#ffd9c4"/>`
      + `</g>`
      + `<g class="dh-ear-r">`
      + `<path d="M91 50 L99 15 C100 11 95 10 90 14 L70 32 Z" fill="#cf7227"/>`
      + `<path d="M89 44 L94 21 L76 33 Z" fill="#ffd9c4"/>`
      + `</g>`
      + `<path d="M60 25 C78 25 90 36 92 52 L98 63 C95 75 88 85 78 91 C71 95 66 96 60 96 C54 96 49 95 42 91 C32 85 25 75 22 63 L28 52 C30 36 42 25 60 25 Z" fill="url(#${uid}-fox)"/>`
      + `<path d="M24 64 C29 61 38 61 45 64 C50 58 55 56 60 60 C65 56 70 58 75 64 C82 61 91 61 96 64 C93 78 82 95 60 95 C38 95 27 78 24 64 Z" fill="#fff2de"/>`
      + `<ellipse cx="46" cy="46" rx="4.2" ry="3.2" fill="#fff2de"/>`
      + `<ellipse cx="74" cy="46" rx="4.2" ry="3.2" fill="#fff2de"/>`
      + `<g class="dh-snout">`
      + `<path class="dh-blep" d="M54.5 81 C54.5 91 65.5 91 65.5 81 Z" fill="#f58398" stroke="#c55268" stroke-width="1.3"/>`
      + `<path d="M53 68.5 C53 65.5 56 64.5 60 64.5 C64 64.5 67 65.5 67 68.5 C67 72 63.5 74.5 60 74.5 C56.5 74.5 53 72 53 68.5 Z" fill="#23160f"/>`
      + `<ellipse cx="58" cy="67" rx="2.5" ry="1.2" fill="#6b5143" opacity=".6"/>`
      + `<path d="M60 74.5 L60 78.5 M49.5 77.5 Q55 83.5 60 78.5 Q65 83.5 70.5 77.5" stroke="#2c1b12" stroke-width="2.2" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `</g>`
      + `<g class="dh-eyes-open">`
      + `<ellipse cx="44.5" cy="56.5" rx="4.8" ry="4.5" fill="#23160f" transform="rotate(-8 44.5 56.5)"/>`
      + `<circle cx="43.2" cy="54.8" r="1.6" fill="#fff"/>`
      + `<ellipse cx="75.5" cy="56.5" rx="4.8" ry="4.5" fill="#23160f" transform="rotate(8 75.5 56.5)"/>`
      + `<circle cx="74.2" cy="54.8" r="1.6" fill="#fff"/>`
      + `</g>`
      + `<g class="dh-eyes-happy" stroke="#23160f" stroke-width="3" fill="none" stroke-linecap="round">`
      + `<path d="M39 58 Q44.5 51 50.5 57.5"/>`
      + `<path d="M69.5 57.5 Q75.5 51 81 58"/>`
      + `</g>`
      + `</g></svg>`,

    husky: uid => `${OPEN_SVG}`
      + `<defs>`
      + `<linearGradient id="${uid}-slate" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#4e5e75"/><stop offset="65%" stop-color="#334054"/><stop offset="100%" stop-color="#222b3a"/>`
      + `</linearGradient>`
      + `</defs>`
      + SPARKLES
      + `<g class="dh-head">`
      + `<path d="M26 88 C36 112 84 112 94 88 L88 106 C72 115 48 115 32 106 Z" fill="#eef4fb"/>`
      + `<path d="M37 96 Q60 107 83 96" stroke="#3687c9" stroke-width="6.5" fill="none" stroke-linecap="round"/>`
      + `<g class="dh-ear-l">`
      + `<path d="M33 46 L25 11 C25 8 30 8 34 12 L52 30 Z" fill="url(#${uid}-slate)"/>`
      + `<path d="M34 41 L30 18 L46 32 Z" fill="#dce6f2"/>`
      + `</g>`
      + `<g class="dh-ear-r">`
      + `<path d="M87 46 L95 11 C95 8 90 8 86 12 L68 30 Z" fill="url(#${uid}-slate)"/>`
      + `<path d="M86 41 L90 18 L74 32 Z" fill="#dce6f2"/>`
      + `</g>`
      + `<path d="M60 22 C79 22 91 34 92 52 L97 64 C94 76 86 87 76 93 C69 96 65 97 60 97 C55 97 51 96 44 93 C34 87 26 76 23 64 L28 52 C29 34 41 22 60 22 Z" fill="url(#${uid}-slate)"/>`
      + `<path d="M60 29 L63.5 41 C70 36 81 39 85 50 C90 54 93 60 92 67 C89 82 77 95 60 95 C43 95 31 82 28 67 C27 60 30 54 35 50 C39 39 50 36 56.5 41 Z" fill="#f4f8fd"/>`
      + `<path d="M37 46 Q45 41 53 46" stroke="#3c4b61" stroke-width="2.4" fill="none" stroke-linecap="round" opacity=".7"/>`
      + `<path d="M67 46 Q75 41 83 46" stroke="#3c4b61" stroke-width="2.4" fill="none" stroke-linecap="round" opacity=".7"/>`
      + `<g class="dh-snout">`
      + `<path class="dh-blep" d="M54 82 C54 92 66 92 66 82 Z" fill="#f48096" stroke="#c35067" stroke-width="1.3"/>`
      + `<path d="M52 68 C52 64.5 55.5 63 60 63 C64.5 63 68 64.5 68 68 C68 72 64 75 60 75 C56 75 52 72 52 68 Z" fill="#1c222e"/>`
      + `<ellipse cx="57.5" cy="66.2" rx="3" ry="1.3" fill="#5e718c" opacity=".6"/>`
      + `<path d="M60 75 L60 79.5 M49.5 78.5 Q55 84 60 79.5 Q65 84 70.5 78.5" stroke="#242c3b" stroke-width="2.1" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`
      + `</g>`
      + `<g class="dh-eyes-open">`
      + `<ellipse cx="45" cy="56" rx="6" ry="5.1" fill="#1e2736" transform="rotate(-7 45 56)"/>`
      + `<circle cx="45" cy="56" r="4" fill="#6fd1ff"/>`
      + `<circle cx="45" cy="56" r="2" fill="#101826"/>`
      + `<circle cx="43.3" cy="54" r="1.5" fill="#fff"/>`
      + `<ellipse cx="75" cy="56" rx="6" ry="5.1" fill="#1e2736" transform="rotate(7 75 56)"/>`
      + `<circle cx="75" cy="56" r="4" fill="#6fd1ff"/>`
      + `<circle cx="75" cy="56" r="2" fill="#101826"/>`
      + `<circle cx="73.3" cy="54" r="1.5" fill="#fff"/>`
      + `</g>`
      + `<g class="dh-eyes-happy" stroke="#1e2736" stroke-width="3" fill="none" stroke-linecap="round">`
      + `<path d="M39 57.5 Q45 50.5 51 57.5"/>`
      + `<path d="M69 57.5 Q75 50.5 81 57.5"/>`
      + `</g>`
      + `</g></svg>`,

    blacklab: uid => `${OPEN_SVG}`
      + `<defs>`
      + `<radialGradient id="${uid}-blackfur" cx="46%" cy="32%" r="68%">`
      + `<stop offset="0%" stop-color="#484f5c"/><stop offset="48%" stop-color="#262a31"/><stop offset="100%" stop-color="#14161a"/>`
      + `</radialGradient>`
      + `<linearGradient id="${uid}-labear" x1="0" y1="0" x2="0" y2="1">`
      + `<stop offset="0%" stop-color="#323740"/><stop offset="100%" stop-color="#14161a"/>`
      + `</linearGradient>`
      + `<radialGradient id="${uid}-labmuzzle" cx="50%" cy="38%" r="60%">`
      + `<stop offset="0%" stop-color="#3b414c"/><stop offset="100%" stop-color="#1e2127"/>`
      + `</radialGradient>`
      + `</defs>`
      + SPARKLES
      + `<g class="dh-head">`
      + `<path d="M33 94 Q60 112 87 94 L82 108 Q60 115 38 108 Z" fill="#1b1e23"/>`
      + `<path d="M36 96 Q60 107 84 96" stroke="#2c7a52" stroke-width="7.5" fill="none" stroke-linecap="round"/>`
      + `<circle cx="60" cy="105" r="5" fill="#e5ad4d" stroke="#8a5b16" stroke-width="1.4"/>`
      + `<g class="dh-ear-l">`
      + `<path d="M35 37 C18 40 12 63 18 80 C22 89 31 89 35 79 C38 71 39 54 39 41 Z" fill="url(#${uid}-labear)" stroke="#505866" stroke-width="1" stroke-opacity=".45"/>`
      + `<path d="M27 46 C20 55 19 67 23 77" stroke="#6c7687" stroke-width="2" fill="none" stroke-linecap="round" opacity=".35"/>`
      + `</g>`
      + `<g class="dh-ear-r">`
      + `<path d="M85 37 C102 40 108 63 102 80 C98 89 89 89 85 79 C82 71 81 54 81 41 Z" fill="url(#${uid}-labear)" stroke="#505866" stroke-width="1" stroke-opacity=".45"/>`
      + `<path d="M93 46 C100 55 101 67 97 77" stroke="#6c7687" stroke-width="2" fill="none" stroke-linecap="round" opacity=".35"/>`
      + `</g>`
      + `<path d="M60 21 C78 21 91 33 92 52 C94 62 92 74 86 82 C79 92 71 97 60 97 C49 97 41 92 34 82 C28 74 26 62 28 52 C29 33 42 21 60 21 Z" fill="url(#${uid}-blackfur)" stroke="#5a6373" stroke-width="1.15" stroke-opacity=".42"/>`
      + `<ellipse cx="60" cy="34" rx="18" ry="8.5" fill="#7c8799" opacity=".2"/>`
      + `<g class="dh-snout">`
      + `<path d="M38 71 C38 59 48 55 60 55 C72 55 82 59 82 71 C82 84 72 93 60 93 C48 93 38 84 38 71 Z" fill="url(#${uid}-labmuzzle)"/>`
      + `<ellipse cx="60" cy="60.5" rx="10" ry="3.5" fill="#7c8799" opacity=".22"/>`
      + `<path class="dh-blep" d="M53.5 83.5 C53.5 94 66.5 94 66.5 83.5 Z" fill="#f37e93" stroke="#be4e64" stroke-width="1.3"/>`
      + `<path d="M50 67 C50 63 54.5 61.5 60 61.5 C65.5 61.5 70 63 70 67 C70 71.8 65 75 60 75 C55 75 50 71.8 50 67 Z" fill="#0d0e11"/>`
      + `<ellipse cx="56.5" cy="65" rx="4" ry="1.6" fill="#929dad" opacity=".48"/>`
      + `<path d="M60 75 L60 80 M49 79 Q54.5 85 60 80 Q65.5 85 71 79" stroke="#788292" stroke-width="2" fill="none" stroke-linecap="round" stroke-linejoin="round" opacity=".75"/>`
      + `</g>`
      + `<g class="dh-eyes-open">`
      + `<circle cx="45" cy="55.5" r="5.5" fill="#120d0a"/>`
      + `<circle cx="45" cy="55.5" r="4" fill="#a86220"/>`
      + `<circle cx="45" cy="55.5" r="2.2" fill="#140c06"/>`
      + `<circle cx="43.3" cy="53.4" r="1.7" fill="#fff"/>`
      + `<circle cx="47" cy="57.4" r=".8" fill="#fff" opacity=".8"/>`
      + `<circle cx="75" cy="55.5" r="5.5" fill="#120d0a"/>`
      + `<circle cx="75" cy="55.5" r="4" fill="#a86220"/>`
      + `<circle cx="75" cy="55.5" r="2.2" fill="#140c06"/>`
      + `<circle cx="73.3" cy="53.4" r="1.7" fill="#fff"/>`
      + `<circle cx="77" cy="57.4" r=".8" fill="#fff" opacity=".8"/>`
      + `</g>`
      + `<g class="dh-eyes-happy" stroke="#d9b682" stroke-width="3" fill="none" stroke-linecap="round">`
      + `<path d="M39 57 Q45 50 51 57"/>`
      + `<path d="M69 57 Q75 50 81 57"/>`
      + `</g>`
      + `</g></svg>`,
  });

  let nextId = 0;

  function svg(breed) {
    if (typeof breed !== 'string' || !Object.hasOwn(TEMPLATES, breed)) return '';
    return TEMPLATES[breed](`dog-${++nextId}`);
  }

  // Static CSS images have no page styles. Omit the success expression in these copies.
  const images = new Map();
  function image(breed) {
    if (!images.has(breed)) {
      const art = svg(breed).replace(/class="dh-(sparkle|eyes-happy|blep)"/g, 'display="none"');
      if (!art) return '';
      images.set(breed, `url("data:image/svg+xml,${encodeURIComponent(art)}")`);
    }
    return images.get(breed);
  }

  globalThis.dogLogo = Object.freeze({ svg, image });
})();

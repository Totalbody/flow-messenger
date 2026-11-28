// Fonts a clinic can pick. "safe" ones are on every computer; Google fonts
// show in Apple Mail, iOS and most phones, and fall back to the stack in Gmail
// and Outlook, so each one names a close safe font to fall back to.
export const FONTS = {
  georgia:      { label: "Georgia (classic serif)", stack: "Georgia,'Times New Roman',serif" },
  times:        { label: "Times New Roman", stack: "'Times New Roman',Times,serif" },
  arial:        { label: "Arial", stack: "Arial,Helvetica,sans-serif" },
  helvetica:    { label: "Helvetica", stack: "'Helvetica Neue',Helvetica,Arial,sans-serif" },
  verdana:      { label: "Verdana", stack: "Verdana,Geneva,sans-serif" },
  trebuchet:    { label: "Trebuchet", stack: "'Trebuchet MS',Arial,sans-serif" },
  inter:        { label: "Inter", stack: "Inter,Arial,Helvetica,sans-serif", g: "Inter:wght@400;600;700" },
  lato:         { label: "Lato", stack: "Lato,Arial,Helvetica,sans-serif", g: "Lato:wght@400;700" },
  montserrat:   { label: "Montserrat", stack: "Montserrat,Arial,Helvetica,sans-serif", g: "Montserrat:wght@400;600;700" },
  nunito:       { label: "Nunito (rounded)", stack: "Nunito,Arial,Helvetica,sans-serif", g: "Nunito:wght@400;600;700" },
  poppins:      { label: "Poppins", stack: "Poppins,Arial,Helvetica,sans-serif", g: "Poppins:wght@400;600;700" },
  opensans:     { label: "Open Sans", stack: "'Open Sans',Arial,Helvetica,sans-serif", g: "Open+Sans:wght@400;600;700" },
  roboto:       { label: "Roboto", stack: "Roboto,Arial,Helvetica,sans-serif", g: "Roboto:wght@400;500;700" },
  raleway:      { label: "Raleway", stack: "Raleway,Arial,Helvetica,sans-serif", g: "Raleway:wght@400;600;700" },
  playfair:     { label: "Playfair Display (elegant serif)", stack: "'Playfair Display',Georgia,serif", g: "Playfair+Display:wght@500;700" },
  merriweather: { label: "Merriweather", stack: "Merriweather,Georgia,serif", g: "Merriweather:wght@400;700" },
  lora:         { label: "Lora", stack: "Lora,Georgia,serif", g: "Lora:wght@400;600;700" },
  dmserif:      { label: "DM Serif Display", stack: "'DM Serif Display',Georgia,serif", g: "DM+Serif+Display" },
};

const LEGACY = { serif: "georgia", sans: "arial" };
export const fontKey = (k, d) => (FONTS[k] ? k : FONTS[LEGACY[k]] ? LEGACY[k] : d);
export const fontStack = (k) => (FONTS[k] || FONTS.arial).stack;

// One stylesheet link for whichever chosen fonts are Google fonts.
export function fontLink(keys) {
  const fams = [...new Set(keys)].map((k) => FONTS[k]?.g).filter(Boolean);
  return fams.length ? `<link href="https://fonts.googleapis.com/css2?${fams.map((f) => "family=" + f).join("&")}&display=swap" rel="stylesheet">` : "";
}

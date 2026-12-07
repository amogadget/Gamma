import React from "react";

// A small window of the app in each theme, so the themes compare at a
// glance (Settings → Appearance › Theme): the chrome with its tab and a
// sidebar whose open item is lit, and a page with a title, lines of text,
// a highlight, a figure and a button. Each scene is painted from its
// theme's own tokens: it carries the theme's data-theme / data-scheme, and
// tokens.css resolves the colours inside any element that does
// (illustrations.css picks the roles: chrome, content, text, accent).
// System is Light with Dark over its right half.
function ThemeScene({ theme, scheme }) {
  return (
    <g className="themeScene" data-theme={theme} data-scheme={scheme}>
      <rect className="themeChrome" width="160" height="100" />
      <circle className="themeInkFill" cx="10" cy="9.5" r="2.5" opacity=".35" />
      <rect className="themeContent" x="20" y="4" width="38" height="11" rx="3" />
      <path className="themeInk" d="M26 9.5h20" strokeWidth="2.5" strokeLinecap="round" opacity=".45" />
      <rect className="themeAccentSoft" x="5" y="22" width="24" height="9" rx="2.5" />
      <g className="themeInk" strokeWidth="2.5" strokeLinecap="round">
        <path d="M9 26.5h14" opacity=".55" />
        <path d="M9 39h12M9 48h16M9 57h10M9 66h14" opacity=".25" />
      </g>
      <rect className="themeContent" x="35" y="20" width="120" height="76" rx="5" />
      <path className="themeInk" d="M46 33h44" strokeWidth="4.5" strokeLinecap="round" opacity=".85" />
      <rect className="themeAccent" x="44" y="42" width="40" height="8" rx="2" opacity=".2" />
      <g className="themeInk" strokeWidth="2.5" strokeLinecap="round" opacity=".28">
        <path d="M46 46h50M46 55h52M46 64h44M46 73h50M46 82h34" />
      </g>
      <circle className="themeAccent" cx="127" cy="52" r="11" opacity=".18" />
      <path className="themeAccent" d="M113 70l13-18 15 18z" opacity=".5" />
      <rect className="themeAccent" x="118" y="79" width="28" height="9" rx="4.5" />
    </g>
  );
}

export function ThemePreview({ theme, scheme }) {
  const clipId = React.useId();
  if (theme !== "system") {
    return <svg className="setPicturePreview" viewBox="0 0 160 100" aria-hidden="true"><ThemeScene theme={theme} scheme={scheme} /></svg>;
  }
  return (
    <svg className="setPicturePreview" viewBox="0 0 160 100" aria-hidden="true">
      <defs><clipPath id={clipId}><path d="M80 0h80v100H80z" /></clipPath></defs>
      <ThemeScene theme="light" scheme="light" />
      <g clipPath={`url(#${clipId})`}><ThemeScene theme="dark" scheme="dark" /></g>
    </svg>
  );
}

// A PDF page as the viewer draws it, light or (`dark`) dark: the Dark PDF
// pages row's icon. Its paper is light whatever the theme (illustrations.css).
export function PdfPreview({ dark }) {
  return (
    <svg className={`appearancePdfPreview${dark ? " isDark" : ""}`} viewBox="0 0 64 78" aria-hidden="true">
      <rect className="appearancePdfPaper" x="1" y="1" width="62" height="76" rx="4" />
      <g fill="currentColor">
        <rect x="11" y="13" width="29" height="3" rx="1.5" />
        <rect x="11" y="21" width="41" height="2" rx="1" opacity=".35" />
        <rect x="11" y="27" width="35" height="2" rx="1" opacity=".35" />
        <circle cx="25" cy="45" r="9" opacity=".12" />
        <path d="M22 54l11-17 12 17z" opacity=".4" />
        <rect x="11" y="62" width="41" height="2" rx="1" opacity=".35" />
        <rect x="11" y="68" width="27" height="2" rx="1" opacity=".35" />
      </g>
    </svg>
  );
}


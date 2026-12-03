import { ImageResponse } from "next/og";

export const alt = "MedicOS: agenda médica en línea para el norte de México";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

// An image can't read CSS tokens: these are the mint (patient) and slate palette values from globals.css.
const MINT_50 = "#F6FBF9";
const MINT_100 = "#D7EFE6";
const MINT_900 = "#1F4F45";
const SLATE_700 = "#394150";
const SLATE_900 = "#0F172A";

/** Link preview for WhatsApp, Facebook, X and search results. */
export default function OpengraphImage() {
  return new ImageResponse(
    <div
      style={{
        width: "100%",
        height: "100%",
        display: "flex",
        flexDirection: "column",
        justifyContent: "space-between",
        padding: 80,
        background: MINT_50,
        color: SLATE_900,
        fontFamily: "sans-serif",
      }}
    >
      <div style={{ display: "flex", alignItems: "center", gap: 20 }}>
        <div
          style={{
            width: 64,
            height: 64,
            borderRadius: 14,
            background: MINT_900,
            color: "white",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            fontSize: 48,
          }}
        >
          +
        </div>
        <div style={{ fontSize: 40, fontWeight: 600 }}>MedicOS</div>
      </div>
      <div style={{ display: "flex", flexDirection: "column", gap: 24 }}>
        <div style={{ fontSize: 72, fontWeight: 600, lineHeight: 1.1, maxWidth: 950 }}>
          Agenda con médicos del norte de México
        </div>
        <div style={{ fontSize: 34, color: SLATE_700, maxWidth: 950 }}>
          Ves el precio de la consulta y los horarios libres antes de reservar.
        </div>
      </div>
      <div style={{ display: "flex", gap: 16 }}>
        {["Precios claros", "Horarios libres", "Gratis para pacientes"].map((label) => (
          <div
            key={label}
            style={{ background: MINT_100, color: MINT_900, borderRadius: 12, padding: "10px 22px", fontSize: 28 }}
          >
            {label}
          </div>
        ))}
      </div>
    </div>,
    size,
  );
}

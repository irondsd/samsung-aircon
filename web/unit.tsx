import type { ReactNode } from "react";
import type { Settings } from "./controller";

const streams = Array.from({ length: 9 }, (_, i) => {
  const x = 76 + i * 26;
  const spread = (i - 4) * 9;
  return `M${x} 92 C${x + spread * 0.2} 130 ${x + spread * 0.5} 170 ${x + spread} 226`;
});

/** The indoor unit, with airflow that follows fan speed and swing. */
export function Unit({
  on,
  fan,
  direction,
}: {
  on: boolean;
  fan: number;
  direction: string;
}) {
  return (
    <svg
      className="unit"
      viewBox="0 0 360 232"
      aria-hidden="true"
      data-on={on || undefined}
      data-fan={fan}
      data-swing={direction}
    >
      <g className="tilt">
        <g className="sway">
          {streams.map((d) => (
            <path key={d} className="stream" d={d} pathLength={100} />
          ))}
        </g>
      </g>
      <path
        className="case"
        d="M34 14H326Q336 14 337 24L341 66Q341 88 320 88H40Q19 88 19 66L23 24Q24 14 34 14Z"
      />
      <path className="seam" d="M22 60H338" />
      <rect className="outlet" x="46" y="70" width="268" height="10" rx="5" />
      <circle className="lamp" cx="314" cy="44" r="3.5" />
    </svg>
  );
}

function Icon({ children }: { children: ReactNode }) {
  return (
    <svg className="icon" viewBox="0 0 24 24" aria-hidden="true">
      {children}
    </svg>
  );
}

export function PowerIcon() {
  return (
    <Icon>
      <path d="M12 3v8M7 6.3a7.5 7.5 0 1 0 10 0" />
    </Icon>
  );
}

const blade = "M12 10.5C10 7 11 3.5 14 3.5S17 8 13.3 11.2";
const icons: Record<Settings["mode"], ReactNode> = {
  Cool: [0, 60, 120].map((a) => (
    <path
      key={a}
      transform={`rotate(${a} 12 12)`}
      d="M12 3v18M9.5 4.5 12 7l2.5-2.5M9.5 19.5 12 17l2.5 2.5"
    />
  )),
  Heat: (
    <>
      <circle cx="12" cy="12" r="4" />
      {[0, 45, 90, 135, 180, 225, 270, 315].map((a) => (
        <path key={a} transform={`rotate(${a} 12 12)`} d="M12 2.5v2.5" />
      ))}
    </>
  ),
  Dry: (
    <path d="M12 3.5c3.5 4.2 5.8 7 5.8 10.3a5.8 5.8 0 0 1-11.6 0C6.200 10.500 8.500 7.700 12 3.500Z" />
  ),
  Wind: [0, 120, 240].map((a) => (
    <path key={a} transform={`rotate(${a} 12 12)`} d={blade} />
  )),
  Auto: <path d="M5 19 12 4.500 19 19M7.800 14h8.400" />,
};

export function ModeIcon({ mode }: { mode: Settings["mode"] }) {
  return <Icon>{icons[mode]}</Icon>;
}

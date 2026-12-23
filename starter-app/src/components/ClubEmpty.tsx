import { useContext, useId, type ReactNode } from "react";
import { publicBoard } from "../app/sessionContext";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyMedia,
  EmptyTitle,
} from "./ui/empty";
import "./clubEmpty.css";

// The same little eight ball checks the calendar, mail or receipts. Decorative only.
export function EightBall({ state }: { state: "dates" | "mail" | "receipt" }) {
  const ink = useId();
  return (
    <svg
      viewBox="0 0 200 148"
      aria-hidden="true"
      className="eightBall"
      fill="none"
    >
      <defs>
        <radialGradient id={ink} cx=".32" cy=".22" r=".8">
          <stop stopColor="#616579" />
          <stop offset=".52" stopColor="#292b39" />
          <stop offset="1" stopColor="#0c0e16" />
        </radialGradient>
      </defs>
      <ellipse cx="102" cy="133" rx="74" ry="7" fill="#000" opacity=".38" />
      <g stroke="#e6bd52" strokeWidth="3" strokeLinecap="round">
        <path d="M26 43h12m-6-6v12M161 24h8m-4-4v8M177 47l4-5M181 52l6-1" />
      </g>
      <path d="M74 107l-5 16m38-16 6 16" stroke="#101119" strokeWidth="9" />
      <path
        d="M53 131c-9-7 13-23 24-12 3 4 3 8 2 12zm52 0c-3-15 12-19 23-10 6 5 6 9 2 10z"
        fill="#f0bd49"
        stroke="#171820"
        strokeWidth="3"
      />
      <path
        d="M53 130h26m26 0h25"
        stroke="#fff2cf"
        strokeWidth="4"
        strokeLinecap="round"
      />
      <g className="ballBody">
        <path
          d="M59 81Q26 108 28 78"
          stroke="#10121a"
          strokeWidth="9"
          strokeLinecap="round"
        />
        <g
          className="ballWave"
          fill="#fdf6df"
          stroke="#191b23"
          strokeWidth="2.5"
        >
          <path d="M22 83c-9-4-14-17-10-20 3-3 6 2 8 5-4-12 3-16 7-4 0-9 8-9 8 4 6-7 11-1 6 6l-8 10z" />
          <rect x="19" y="79" width="18" height="8" rx="4" fill="#e5c578" />
        </g>
        <circle
          cx="91"
          cy="68"
          r="50"
          fill={`url(#${ink})`}
          stroke="#888897"
          strokeWidth="1.5"
        />
        <path
          d="M53 52q6-16 23-21"
          stroke="#ffffff"
          opacity=".4"
          strokeWidth="5"
          strokeLinecap="round"
        />
        <g transform="rotate(-12 89 40)">
          <ellipse cx="89" cy="40" rx="15" ry="14" fill="#fff7e4" />
          <g stroke="#1a1b25" strokeWidth="3">
            <circle cx="89" cy="36" r="3.5" />
            <ellipse cx="89" cy="44" rx="4.6" ry="4" />
          </g>
        </g>
        <g className="ballEyes" fill="#fffcf3">
          <ellipse cx="78" cy="73" rx="5" ry="8" />
          <ellipse cx="111" cy="73" rx="5" ry="8" />
        </g>
        <path
          d="M87 84q7 10 15 0"
          stroke="#fff5dd"
          strokeWidth="3"
          strokeLinecap="round"
        />
        <path
          d="M65 84h6m46 0h6"
          stroke="#ee9785"
          strokeWidth="4"
          strokeLinecap="round"
        />
        <g transform="rotate(10 152 94)" strokeLinejoin="round" strokeWidth="3">
          <rect
            x="129"
            y="74"
            width="47"
            height="39"
            rx="5"
            fill="#fff5da"
            stroke="#11131d"
          />
          {state === "mail" ? (
            <path d="M131 77l22 19 21-19" stroke="#ac7210" />
          ) : state === "receipt" ? (
            <path d="M138 84h29m-29 9h20m-20 9h27" stroke="#4a4a60" />
          ) : (
            <>
              <path d="M131 85V79q0-3 3-3h37q3 0 3 3v6Z" fill="#e9b641" />
              <path
                d="M141 70v10m23-10v10"
                stroke="#0f111b"
                strokeWidth="4"
                strokeLinecap="round"
              />
              <path d="M138 92h5m6 0h5m6 0h5m-27 10h5m6 0h5" stroke="#52566a" />
              <circle cx="163" cy="102" r="4" fill="#d2841e" />
            </>
          )}
        </g>
        <path
          d="M128 101c11-7 17 2 9 5 9 0 6 8-1 8-3 8-18 6-18-6 0-10 9-17 10-7Z"
          fill="#faf3de"
          stroke="#141620"
          strokeWidth="2.5"
        />
      </g>
    </svg>
  );
}

const content = {
  dates: [
    "No tournament scheduled yet",
    "Check back later for the next tournament dates and when you can enter.",
  ],
  mail: [
    "No messages yet.",
    "Your match reminders and reserve call-ups will appear here.",
  ],
  receipt: [
    "No receipts yet",
    "When an official records your payment or applies your entry credit, the receipt will appear here.",
  ],
};

export function ClubEmpty({
  state = "dates",
  description: customDescription,
  children,
}: {
  state?: keyof typeof content;
  description?: string;
  children?: ReactNode;
}) {
  const { error, cached } = useContext(publicBoard);
  if (state === "dates" && (error || cached))
    return (
      <p role="status">
        {error
          ? "Tournament dates are unavailable. Check your connection."
          : "Waiting for the latest tournament dates…"}
      </p>
    );
  const [title, description] = content[state];
  return (
    <Empty
      className={"clubEmpty " + (state === "dates" ? "clubDates" : "clubSmall")}
    >
      <EmptyHeader>
        <EmptyMedia>
          <EightBall state={state} />
        </EmptyMedia>
        <EmptyTitle>{title}</EmptyTitle>
        <EmptyDescription>{customDescription ?? description}</EmptyDescription>
      </EmptyHeader>
      {children}
    </Empty>
  );
}

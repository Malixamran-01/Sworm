import type { SVGProps } from "react";

/** Icons drawn from the v2 mockups: 24px grid, 2px stroke, round caps. */
const base = (size: number): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: "0 0 24 24",
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.5,
  strokeLinecap: "round",
  strokeLinejoin: "round",
  "aria-hidden": true,
});

type P = { size?: number };

export const HomeIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}>
    <path d="M3 11l9-8 9 8M5 10v10h14V10" />
  </svg>
);
export const InboxIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}>
    <path d="M3 13h5l2 3h4l2-3h5M5 5h14l2 8v6H3v-6z" />
  </svg>
);
export const PlugIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}>
    <path d="M9 2v6M15 2v6M6 8h12v3a6 6 0 0 1-12 0zM12 17v5" />
  </svg>
);
export const SearchIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </svg>
);
export const GaugeIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}>
    <path d="M12 14l4-4M4 18a9 9 0 1 1 16 0" />
  </svg>
);
export const GearIcon = ({ size = 18 }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="3" />
    <path d="M12 2v3M12 19v3M2 12h3M19 12h3M4.9 4.9 7 7M17 17l2.1 2.1M4.9 19.1 7 17M17 7l2.1-2.1" />
  </svg>
);
export const SignOutIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M15 4h4v16h-4M10 8l-4 4 4 4M6 12h10" />
  </svg>
);
export const SunIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="4" />
    <path d="M12 2v2M12 20v2M2 12h2M20 12h2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4" />
  </svg>
);
export const MoonIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M21 13a8 8 0 1 1-10-10 7 7 0 0 0 10 10z" />
  </svg>
);
export const PlusIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M12 5v14M5 12h14" />
  </svg>
);
export const CheckIcon = ({ size = 12 }: P) => (
  <svg {...base(size)} strokeWidth={3}>
    <path d="M5 12l5 5L20 7" />
  </svg>
);
export const CloseIcon = ({ size = 12 }: P) => (
  <svg {...base(size)} strokeWidth={3}>
    <path d="M6 6l12 12M18 6L6 18" />
  </svg>
);
export const ChevronIcon = ({ size = 14, open }: P & { open?: boolean }) => (
  <svg
    {...base(size)}
    style={{
      transform: open ? "rotate(90deg)" : undefined,
      transition: "transform 120ms",
    }}
  >
    <path d="M9 6l6 6-6 6" />
  </svg>
);

export const MenuIcon = ({ size = 20 }: P) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="2"
    strokeLinecap="round"
    aria-hidden
  >
    <path d="M4 6h16M4 12h16M4 18h16" />
  </svg>
);

// Engine backends and their tools: 16 px line icons at stroke 1.5, plain marks rather than vendor logos.
const line = (size: number): SVGProps<SVGSVGElement> => ({
  ...base(size),
  strokeWidth: 1.5,
});

/** CUDA: a graphics card, with its fan and the edge that plugs in. */
export const GpuIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <rect x="3" y="6" width="18" height="10" rx="2" />
    <circle cx="9.5" cy="11" r="2.75" />
    <path d="M15 9.5h3M15 12.5h3M7 16v3h9v-3M3 6V4" />
  </svg>
);
/** Vulkan: a triangle split into a mesh, the shape a graphics API draws. */
export const VulkanIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M12 3.5 21 19.5H3z" />
    <path d="M7.5 11.5h9L12 19.5z" />
  </svg>
);
/** Metal: a hexagon, for Apple's GPU. */
export const MetalIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M12 2.5 20.5 7.25v9.5L12 21.5l-8.5-4.75v-9.5z" />
    <path d="M12 12 20.5 7.25M12 12v9.5M12 12 3.5 7.25" />
  </svg>
);
/** CPU: a chip with its pins. */
export const CpuIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <rect x="6" y="6" width="12" height="12" rx="2" />
    <rect x="9.5" y="9.5" width="5" height="5" rx="1" />
    <path d="M9.5 2.5v3.5M14.5 2.5v3.5M9.5 18v3.5M14.5 18v3.5M2.5 9.5H6M2.5 14.5H6M18 9.5h3.5M18 14.5h3.5" />
  </svg>
);
/** Automatic: one path that forks, the engine picking a way. */
export const AutoIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M12 21v-6M12 15 6 9M12 15l6-6M9 9H6v3M15 9h3v3" />
  </svg>
);
export const RefreshIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M20.5 12a8.5 8.5 0 1 1-2.5-6l2.5 2.5" />
    <path d="M20.5 3.5v5h-5" />
  </svg>
);
export const CopyIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <rect x="9" y="9" width="11.5" height="11.5" rx="2" />
    <path d="M5.5 15H5a1.5 1.5 0 0 1-1.5-1.5V5A1.5 1.5 0 0 1 5 3.5h8.5A1.5 1.5 0 0 1 15 5v.5" />
  </svg>
);

// Navigation, task and inbox marks: lucide-style line icons at 16 px, stroke 1.5.
export const TasksIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M10 6h10M10 12h10M10 18h10" />
    <path d="m3.5 6 1.5 1.5L7.5 5M3.5 12l1.5 1.5L7.5 11" />
    <circle cx="5.5" cy="18" r="1.25" />
  </svg>
);
export const WorkflowIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <rect x="3" y="3.5" width="7" height="6" rx="1.5" />
    <rect x="14" y="14.5" width="7" height="6" rx="1.5" />
    <path d="M6.5 9.5v3a2 2 0 0 0 2 2h5.5" />
  </svg>
);
export const LibraryIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M4 19.5V5a1.5 1.5 0 0 1 1.5-1.5H18a1 1 0 0 1 1 1V17H6a2 2 0 0 0-2 2.5 2 2 0 0 0 2 1.5h13" />
    <path d="M8.5 8h6" />
  </svg>
);
export const ActivityIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M3 12h4l2.5-6 5 12 2.5-6h4" />
  </svg>
);
export const SpendIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M4 20V10M10 20V4M16 20v-7M22 20H2" />
  </svg>
);
/** An approval waiting: a stamp. */
export const ApproveIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M15 20v-1.5a4 4 0 0 0-4-4H6.5a4 4 0 0 0-4 4V20" /><circle cx="8.75" cy="7.5" r="3.5" /><path d="m16 11 2 2 4-4" />
  </svg>
);
export const QuestionIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M20 12a8 8 0 0 1-11.6 7.1L4 20l1-4.2A8 8 0 1 1 20 12z" />
    <path d="M10 10a2 2 0 1 1 2.8 1.8c-.5.2-.8.7-.8 1.2M12 15.5v.01" />
  </svg>
);
export const ResultIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M14 3.5H7A1.5 1.5 0 0 0 5.5 5v14A1.5 1.5 0 0 0 7 20.5h10a1.5 1.5 0 0 0 1.5-1.5V8z" />
    <path d="M14 3.5V8h4.5M9 14l2 2 4-4" />
  </svg>
);
export const ProblemIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M10.3 4.2 2.8 17.3A2 2 0 0 0 4.5 20.3h15a2 2 0 0 0 1.7-3L13.7 4.2a2 2 0 0 0-3.4 0z" />
    <path d="M12 9.5v4M12 17v.01" />
  </svg>
);
export const BudgetIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <path d="M19 7V5.5A1.5 1.5 0 0 0 17.5 4h-12A2.5 2.5 0 0 0 3 6.5v11A2.5 2.5 0 0 0 5.5 20h13a1.5 1.5 0 0 0 1.5-1.5V15" />
    <path d="M21 9h-5a3 3 0 0 0 0 6h5zM16.5 12h.01" />
  </svg>
);
export const ClockIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M12 7.5V12l3 2" />
  </svg>
);
export const TeamIcon = ({ size = 16 }: P) => (
  <svg {...base(size)}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0M16 4.6a3.5 3.5 0 0 1 0 6.8M18.5 14.2a6.5 6.5 0 0 1 3 5.8" />
  </svg>
);
export const DownloadIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M12 15V3" />
    <path d="m7 10 5 5 5-5" />
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
  </svg>
);
export const OpenIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M15 3h6v6" />
    <path d="M10 14 21 3" />
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
  </svg>
);
export const ImageIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <rect x="3" y="3" width="18" height="18" rx="2" />
    <circle cx="9" cy="9" r="2" />
    <path d="m21 15-3.1-3.1a2 2 0 0 0-2.8 0L6 21" />
  </svg>
);
export const ChatIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M7.9 20A9 9 0 1 0 4 16.1L2 22Z" />
  </svg>
);
export const SentIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M7 17 17 7" />
    <path d="M7 7h10v10" />
  </svg>
);
export const ReceivedIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M17 7 7 17" />
    <path d="M17 17H7V7" />
  </svg>
);
export const LinkIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
    <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
  </svg>
);
export const WarnIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" />
    <path d="M12 9v4" />
    <path d="M12 17h.01" />
  </svg>
);
/** Something that happens in another system: an event trigger. */
export const BoltIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M4 14a1 1 0 0 1-.78-1.63l9.9-10.2a.5.5 0 0 1 .86.46l-1.92 6.02A1 1 0 0 0 13 10h7a1 1 0 0 1 .78 1.63l-9.9 10.2a.5.5 0 0 1-.86-.46l1.92-6.02A1 1 0 0 0 11 14z" />
  </svg>
);
/** A webhook address another system calls. */
export const WebhookIcon = ({ size = 16 }: P) => (
  <svg {...line(size)}>
    <path d="M18 16.98h-5.99c-1.1 0-1.95.94-2.48 1.9A4 4 0 0 1 2 17c.01-.7.2-1.4.57-2" />
    <path d="m6 17 3.13-5.78c.53-.97.1-2.18-.5-3.1a4 4 0 1 1 6.89-4.06" />
    <path d="m12 6 3.13 5.73C15.66 12.7 16.9 13 18 13a4 4 0 0 1 0 8" />
  </svg>
);

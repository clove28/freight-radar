/**
 * 线性图标（P2.0）
 *
 * 自绘内联 SVG：24×24 viewBox、stroke=currentColor、线宽 1.8、圆头圆角。
 * 零依赖、可整体替换；只做视觉，不含任何业务逻辑。
 */

export type IconName =
  | 'truck'
  | 'gauge'
  | 'list'
  | 'wallet'
  | 'user'
  | 'route'
  | 'calendar'
  | 'fuel'
  | 'toll'
  | 'wrench'
  | 'clock'
  | 'leaf'
  | 'bulb'
  | 'up'
  | 'down'
  | 'home'
  | 'book'
  | 'bed'
  | 'food'
  | 'basket'
  | 'fruit'
  | 'smoke'
  | 'pill'
  | 'phone'
  | 'parking'
  | 'repair'
  | 'fine'
  | 'other'
  | 'chevron'
  | 'check';

const P = ({ d }: { d: string }) => <path d={d} />;

function shape(name: IconName) {
  switch (name) {
    case 'truck':
      return (
        <>
          <P d="M3 16V6.5h11V16" />
          <P d="M14 9.5h3.6L21 13v3h-7" />
          <circle cx="7" cy="17.8" r="1.9" />
          <circle cx="17" cy="17.8" r="1.9" />
        </>
      );
    case 'gauge':
      return (
        <>
          <path d="M3.5 18a8.5 8.5 0 1 1 17 0" />
          <path d="M12 18l4.2-5.2" />
        </>
      );
    case 'list':
      return (
        <>
          <P d="M8.5 7h11M8.5 12h11M8.5 17h11" />
          <circle cx="4.6" cy="7" r="1.1" />
          <circle cx="4.6" cy="12" r="1.1" />
          <circle cx="4.6" cy="17" r="1.1" />
        </>
      );
    case 'wallet':
      return (
        <>
          <rect x="3" y="6" width="18" height="13" rx="3" />
          <P d="M3 10.5h18" />
          <circle cx="16.4" cy="14.6" r="1.2" />
        </>
      );
    case 'user':
      return (
        <>
          <circle cx="12" cy="8.2" r="3.6" />
          <P d="M4.6 20c1.4-3.4 4.1-5 7.4-5s6 1.6 7.4 5" />
        </>
      );
    case 'route':
      return (
        <>
          <circle cx="6" cy="6" r="2" />
          <circle cx="18" cy="18" r="2" />
          <P d="M8 6h5.5a4 4 0 0 1 0 8H9.5a4 4 0 0 0 0 8H16" />
        </>
      );
    case 'calendar':
      return (
        <>
          <rect x="4" y="5" width="16" height="15" rx="2.5" />
          <P d="M4 9.6h16M8.6 3.2v3.4M15.4 3.2v3.4" />
        </>
      );
    case 'fuel':
      return (
        <>
          <P d="M13.5 21V5.5A2.5 2.5 0 0 0 11 3H7a2.5 2.5 0 0 0-2.5 2.5V21" />
          <P d="M4.5 10.5h9" />
          <P d="M2.6 21h12.8" />
          <P d="M13.5 8.5h2.6L18.5 11v6.2a1.8 1.8 0 0 0 3.6 0V13" />
        </>
      );
    case 'toll':
      return (
        <>
          <P d="M4 20.5V9.4L12 4l8 5.4v11.1" />
          <P d="M9 20.5v-6h6v6" />
        </>
      );
    case 'wrench':
      return (
        <>
          <P d="M14.4 6.8a3.9 3.9 0 0 1 5.3-1.1l-2.5 2.5 1.9 1.9 2.5-2.5a3.9 3.9 0 0 1-5 5.1L7.6 21.2a1.9 1.9 0 0 1-2.7-2.7l8.5-8.5a3.9 3.9 0 0 1 1-3.2z" />
        </>
      );
    case 'clock':
      return (
        <>
          <circle cx="12" cy="12" r="8.2" />
          <P d="M12 7.6V12l3 2" />
        </>
      );
    case 'leaf':
      return (
        <>
          <P d="M20.5 3.5c-8.4 0-14 4.2-14 11 0 2.2 1 4.2 2.3 5.4 6.2-1 11.7-6.4 11.7-16.4z" />
          <P d="M4.8 20.4c1.8-4.2 5-7.3 9-9.3" />
        </>
      );
    case 'bulb':
      return (
        <>
          <P d="M9.2 18.4h5.6M10.4 21h3.2" />
          <P d="M12 3a6.2 6.2 0 0 0-3.2 11.5v1.9h6.4v-1.9A6.2 6.2 0 0 0 12 3z" />
        </>
      );
    case 'up':
      return <P d="M12 19V5M6.2 10.8L12 5l5.8 5.8" />;
    case 'down':
      return <P d="M12 5v14M6.2 13.2L12 19l5.8-5.8" />;
    case 'home':
      return (
        <>
          <P d="M4 10.8L12 4l8 6.8" />
          <P d="M6.2 9.8V20h11.6V9.8" />
        </>
      );
    case 'book':
      return (
        <>
          <P d="M5 4.5h8.5A3.5 3.5 0 0 1 17 8v12H8.5A3.5 3.5 0 0 1 5 16.5v-12z" />
          <P d="M8.5 8.5h5.5M8.5 12.5h5.5" />
        </>
      );
    case 'bed':
      return (
        <>
          <P d="M3 19V7.5" />
          <P d="M3 13h18v6" />
          <P d="M7.2 13v-3h5.6v3" />
        </>
      );
    case 'food':
      return (
        <>
          <P d="M6.2 3v8a3 3 0 0 0 6 0V3" />
          <P d="M9.2 11v10" />
          <P d="M17.4 3c-1.6 1.2-2.2 3-2.2 5.2s.6 3.2 2.2 4.2V21" />
        </>
      );
    case 'basket':
      return (
        <>
          <P d="M4.6 9h14.8l-1.5 10.4H6.1z" />
          <P d="M9 9l3-5 3 5" />
        </>
      );
    case 'fruit':
      return (
        <>
          <circle cx="12" cy="14.6" r="6" />
          <P d="M12 8.6c0-2.2 1.2-3.6 3.4-3.6" />
        </>
      );
    case 'smoke':
      return (
        <>
          <P d="M3.5 16.4h12v3.6h-12z" />
          <P d="M17.6 16.4h3v3.6h-3" />
          <P d="M16.4 13.2c1.6-1 1.6-3 0-4" />
        </>
      );
    case 'pill':
      return (
        <>
          <rect x="3.4" y="9.6" width="17.2" height="6.8" rx="3.4" transform="rotate(-45 12 13)" />
          <P d="M12.4 7.6l5.4 5.4" />
        </>
      );
    case 'phone':
      return (
        <>
          <rect x="7" y="3" width="10" height="18" rx="2.4" />
          <P d="M10.8 18.2h2.4" />
        </>
      );
    case 'parking':
      return (
        <>
          <circle cx="12" cy="12" r="8.2" />
          <P d="M10 16.6V8h3.2a3 3 0 0 1 0 6H10" />
        </>
      );
    case 'repair':
      return (
        <>
          <P d="M4 20l8.4-8.4" />
          <P d="M9.6 7.6L12.8 4.4l6.8 6.8-3.2 3.2z" />
        </>
      );
    case 'fine':
      return (
        <>
          <P d="M12 4l9 16.4H3z" />
          <P d="M12 10v4.4" />
          <circle cx="12" cy="17.6" r=".9" />
        </>
      );
    case 'other':
      return (
        <>
          <circle cx="6" cy="12" r="1.4" />
          <circle cx="12" cy="12" r="1.4" />
          <circle cx="18" cy="12" r="1.4" />
        </>
      );
    case 'chevron':
      return <P d="M9.5 6.5L15 12l-5.5 5.5" />;
    case 'check':
      return <P d="M5 12.8l4.4 4.4L19 6.8" />;
    default:
      return null;
  }
}

export default function Icon({
  name,
  size = 20,
  className,
}: {
  name: IconName;
  size?: number;
  className?: string;
}) {
  return (
    <svg
      className={className}
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.8}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      {shape(name)}
    </svg>
  );
}

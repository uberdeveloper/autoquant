import { Component, lazy, StrictMode, Suspense, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Routes, Route, Outlet, Link, useLocation, useParams } from "react-router-dom";
import "./styles/tokens.css";
import Nav from "./components/Nav";
import Footer from "./components/Footer";
import Hero from "./sections/Hero";
import Pipeline from "./sections/Pipeline";
import InMotion from "./sections/InMotion";
import Evidence from "./sections/Evidence";
import Archive from "./sections/Archive";
import FinalCta from "./sections/FinalCta";
import Shell from "./ws/Shell";
import { useRevealRoot } from "./lib/reveal";
import { normalizeBasename } from "./lib/basename";

const Overview = lazy(() => import("./ws/screens/Overview"));
const Feed = lazy(() => import("./ws/screens/Feed"));
const Triage = lazy(() => import("./ws/screens/Triage"));
const Lab = lazy(() => import("./ws/screens/Lab"));
const Backtests = lazy(() => import("./ws/screens/Backtests"));
const Leaderboard = lazy(() => import("./ws/screens/Leaderboard"));
const CatalogScreen = lazy(() => import("./ws/screens/CatalogScreen"));
const Chat = lazy(() => import("./ws/screens/Chat"));
const SpecDetail = lazy(() =>
  import("./ws/screens/Lab").then((m) => ({ default: m.SpecDetail })));
const BacktestDetail = lazy(() =>
  import("./ws/screens/Backtests").then((m) => ({ default: m.BacktestDetail })));

class WorkspaceErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };
  static getDerivedStateFromError() {
    return { hasError: true };
  }
  render() {
    if (this.state.hasError) {
      return (
        <div className="mx-auto flex min-h-[50vh] max-w-3xl flex-col justify-center px-6">
          <div className="font-mono text-xs tracking-widest text-fail">ERROR</div>
          <h1 className="mt-4 text-3xl font-light">This screen failed to load.</h1>
          <p className="mt-4 text-sm text-dim">Try refreshing the page or returning to the overview.</p>
          <p className="mt-6">
            <Link
              to="/workspace"
              onClick={() => this.setState({ hasError: false })}
              className="underline"
            >
              Back to Overview
            </Link>
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

function ResettingWorkspaceBoundary({ children }: { children: ReactNode }) {
  const { pathname } = useLocation();
  return <WorkspaceErrorBoundary key={pathname}>{children}</WorkspaceErrorBoundary>;
}

// Plain div: inside the workspace Shell, which already renders <main>.
function NotFound() {
  return (
    <div className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6">
      <div className="font-mono text-xs tracking-widest text-dim">404</div>
      <h1 className="mt-4 text-5xl font-light">This page doesn&apos;t exist.</h1>
      <p className="mt-4 text-dim">The research workspace has: Overview, Feed,
        Triage, Strategy Lab, Backtests, Leaderboard, Catalog, Chat.</p>
      <p className="mt-6"><Link to="/" className="underline">Home</Link></p>
    </div>
  );
}

function SuspenseFallback() {
  return (
    <div className="flex min-h-[50vh] items-center justify-center">
      <span className="font-mono text-xs tracking-widest text-dim">LOADING…</span>
    </div>
  );
}

function Landing() {
  const ref = useRevealRoot();
  return (
    <main ref={ref}>
      <Hero />
      <Pipeline />
      <InMotion />
      <Evidence />
      <Archive />
      <FinalCta />
    </main>
  );
}

function LandingLayout() {
  return <><Nav /><Landing /><Footer /></>;
}

function SpecDetailRoute() {
  const { slug } = useParams();
  return <SpecDetail slug={slug ?? ""} />;
}

function BacktestDetailRoute() {
  const { slug } = useParams();
  return <BacktestDetail slug={slug ?? ""} />;
}

export default function App() {
  return (
    <StrictMode>
      <BrowserRouter basename={normalizeBasename(import.meta.env.BASE_URL)}>
        <Routes>
          <Route path="/" element={<LandingLayout />} />
          <Route path="/workspace" element={<Shell />}>
            <Route element={<ResettingWorkspaceBoundary><Suspense fallback={<SuspenseFallback />}><Outlet /></Suspense></ResettingWorkspaceBoundary>}>
              <Route index element={<Overview />} />
              <Route path="feed" element={<Feed />} />
              <Route path="triage" element={<Triage />} />
              <Route path="lab" element={<Lab />} />
              <Route path="lab/:slug" element={<SpecDetailRoute />} />
              <Route path="backtests" element={<Backtests />} />
              <Route path="backtests/:slug" element={<BacktestDetailRoute />} />
              <Route path="leaderboard" element={<Leaderboard />} />
              <Route path="catalog" element={<CatalogScreen />} />
              <Route path="chat" element={<Chat />} />
            </Route>
            <Route path="*" element={<NotFound />} />
          </Route>
          <Route path="*" element={<main><NotFound /></main>} />
        </Routes>
      </BrowserRouter>
    </StrictMode>
  );
}

createRoot(document.getElementById("root")!).render(<App />);

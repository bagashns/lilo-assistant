import React, { useCallback, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  BookA,
  ChartColumn,
  House,
  Scissors,
  Settings,
  SquareTerminal,
} from "lucide-react";
import "@fontsource-variable/geist";
import "@fontsource-variable/geist-mono";
import "./colors.css";
import "./LiloApp.css";
import { HomePage } from "./home";
import { InsightsPage } from "./insights";
import LiloSettings, { type DebugHandlers } from "./LiloSettings";
import "./LiloSettings.css";
import "./motion.css";
import { CommandsPage, PairsPage } from "./pages";
import { useLiloData } from "./store";

const TABS = [
  { id: "home", Icon: House },
  { id: "insights", Icon: ChartColumn },
  { id: "commands", Icon: SquareTerminal },
  { id: "dictionary", Icon: BookA },
  { id: "snippets", Icon: Scissors },
] as const;
type Tab = (typeof TABS)[number]["id"];

/** Lilo's own window. */
const LiloApp: React.FC<{ collapsed: boolean; debug: DebugHandlers }> = ({
  collapsed,
  debug,
}) => {
  const { t } = useTranslation();
  const [tab, setTab] = useState<Tab>("home");
  const [settingsOpen, setSettingsOpen] = useState(false);
  const closeSettings = useCallback(() => setSettingsOpen(false), []);
  const { data, write } = useLiloData();
  const props = { data, write };

  return (
    <div className={`lilo ${collapsed ? "collapsed" : ""}`}>
      <aside className="lside">
        <div className="lbrand">
          <svg viewBox="0 0 100 100" aria-hidden="true">
            <rect width="100" height="100" rx="24" />
            <path d="M30.5 28.5v43M50.5 58.5v13M70.5 71.5v0" />
          </svg>
          {/* eslint-disable-next-line i18next/no-literal-string */}
          <span className="llabel">lilo</span>
        </div>
        <nav>
          {TABS.map(({ id, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={tab === id}
              title={collapsed ? t(`lilo.tabs.${id}`) : undefined}
              onClick={() => setTab(id)}
            >
              <Icon size={18} aria-hidden="true" />
              <span className="llabel">{t(`lilo.tabs.${id}`)}</span>
            </button>
          ))}
          <button
            type="button"
            title={collapsed ? t("lilo.tabs.settings") : undefined}
            onClick={() => setSettingsOpen(true)}
          >
            <Settings size={18} aria-hidden="true" />
            <span className="llabel">{t("lilo.tabs.settings")}</span>
          </button>
        </nav>
      </aside>
      <div className="lmain">
        {tab === "home" && <HomePage {...props} />}
        {tab === "insights" && <InsightsPage />}
        {tab === "commands" && <CommandsPage {...props} />}
        {(tab === "dictionary" || tab === "snippets") && (
          <PairsPage key={tab} kind={tab} {...props} />
        )}
      </div>
      {settingsOpen && (
        <LiloSettings {...props} debug={debug} onClose={closeSettings} />
      )}
    </div>
  );
};

export default LiloApp;

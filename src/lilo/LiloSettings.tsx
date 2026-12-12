import React, { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { getVersion } from "@tauri-apps/api/app";
import { emit } from "@tauri-apps/api/event";
import { openUrl } from "@tauri-apps/plugin-opener";
import { type } from "@tauri-apps/plugin-os";
import {
  AudioLines,
  Cpu,
  Database,
  FlaskConical,
  Info,
  Keyboard,
  Monitor,
  Palette,
  SlidersHorizontal,
  X,
} from "lucide-react";
import { commands } from "@/bindings";
import { useSettings } from "@/hooks/useSettings";
import { useOsType } from "@/hooks/useOsType";
import { useShortcutCapture } from "@/hooks/useShortcutCapture";
import { formatKeyCombination } from "@/lib/utils/keyboard";
import { isChinese } from "@/lib/utils/languageSuggestions";
import { Button } from "@/components/ui/Button";
import {
  InlineDescriptions,
  SettingContainer,
} from "@/components/ui/SettingContainer";
import { SettingsGroup } from "@/components/ui/SettingsGroup";
import { ToggleSwitch } from "@/components/ui/ToggleSwitch";
import NoticeChip from "@/components/footer/NoticeChip";
import UpdateChecker from "@/components/update-checker";
import type { OnboardingStep } from "@/components/onboarding/onboardingStore";
import { DebugSettings, ModelsSettings } from "@/components/settings";
import { AccelerationSelector } from "@/components/settings/AccelerationSelector";
import { AirPodsMode } from "@/components/settings/AirPodsMode";
import { AlwaysOnMicrophone } from "@/components/settings/AlwaysOnMicrophone";
import { AppDataDirectory } from "@/components/settings/AppDataDirectory";
import { AppLanguageSelector } from "@/components/settings/AppLanguageSelector";
import { AppendTrailingSpace } from "@/components/settings/AppendTrailingSpace";
import { AudioFeedback } from "@/components/settings/AudioFeedback";
import { AutostartToggle } from "@/components/settings/AutostartToggle";
import { AutoSubmit } from "@/components/settings/AutoSubmit";
import { ChannelSelector } from "@/components/settings/ChannelSelector";
import { ChineseScriptSetting } from "@/components/settings/ChineseScript";
import { ClipboardHandlingSetting } from "@/components/settings/ClipboardHandling";
import { CustomWords } from "@/components/settings/CustomWords";
import { LogDirectory } from "@/components/settings/debug";
import { KeyboardImplementationSelector } from "@/components/settings/debug/KeyboardImplementationSelector";
import { ExperimentalToggle } from "@/components/settings/ExperimentalToggle";
import { FillerWordRemoval } from "@/components/settings/FillerWordRemoval";
import { ModelSettingsCard } from "@/components/settings/general/ModelSettingsCard";
import { HistoryLimit } from "@/components/settings/HistoryLimit";
import { LanguageDetection } from "@/components/settings/LanguageDetection";
import { LazyStreamClose } from "@/components/settings/LazyStreamClose";
import { LongFormChunking } from "@/components/settings/LongFormChunking";
import { MicrophoneSelector } from "@/components/settings/MicrophoneSelector";
import { ModelUnloadTimeoutSetting } from "@/components/settings/ModelUnloadTimeout";
import { MuteWhileRecording } from "@/components/settings/MuteWhileRecording";
import { OutputDeviceSelector } from "@/components/settings/OutputDeviceSelector";
import { PasteMethodSetting } from "@/components/settings/PasteMethod";
import { PostProcessingToggle } from "@/components/settings/PostProcessingToggle";
import { PreferredLanguages } from "@/components/settings/PreferredLanguages";
import { RecordingRetentionPeriodSelector } from "@/components/settings/RecordingRetentionPeriod";
import { ShortcutActivationSetting } from "@/components/settings/ShortcutActivation";
import { ShortcutInput } from "@/components/settings/ShortcutInput";
import { ShowOverlay } from "@/components/settings/ShowOverlay";
import { ShowTrayIcon } from "@/components/settings/ShowTrayIcon";
import { ShowWhatsNewOnUpdate } from "@/components/settings/ShowWhatsNewOnUpdate";
import { StartHidden } from "@/components/settings/StartHidden";
import { ThemeSelector } from "@/components/settings/ThemeSelector";
import { TypingToolSetting } from "@/components/settings/TypingTool";
import { VadBackendSelector } from "@/components/settings/VadBackendSelector";
import { VoiceActivityDetection } from "@/components/settings/VoiceActivityDetection";
import { VolumeSlider } from "@/components/settings/VolumeSlider";
import { ThemePage, type PageProps } from "./pages";
import { readSpeak, saveSpeak } from "./theme";

export interface DebugHandlers {
  onPreviewOnboarding: (step: OnboardingStep) => void;
  onRunOnboarding: () => void;
  onRunModelMigration: () => void;
}

const SECTIONS = [
  { id: "general", Icon: SlidersHorizontal },
  { id: "sound", Icon: AudioLines },
  { id: "model", Icon: Cpu },
  { id: "output", Icon: Keyboard },
  { id: "system", Icon: Monitor },
  { id: "island", Icon: Palette },
  { id: "data", Icon: Database },
  { id: "about", Icon: Info },
  { id: "debug", Icon: FlaskConical },
] as const;
type Section = (typeof SECTIONS)[number]["id"];

const KeyRow: React.FC<{ id: string; label: string; hint: string }> = ({
  id,
  label,
  hint,
}) => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();
  const osType = useOsType();
  const { capturing, partial, start } = useShortcutCapture(id, osType, {
    escapeCancels: true,
  });
  const binding = getSetting("bindings")?.[id]?.current_binding ?? "";

  return (
    <SettingContainer title={label} description={hint} grouped>
      <button
        type="button"
        className="lkey"
        data-capturing={capturing || undefined}
        onClick={() => start()}
      >
        {capturing
          ? partial || t("lilo.settings.pressKey")
          : formatKeyCombination(binding, osType)}
      </button>
    </SettingContainer>
  );
};

const General: React.FC = () => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();
  const speaksChinese =
    (getSetting("spoken_languages") ?? []).some(isChinese) ||
    (getSetting("chinese_script") ?? "as_transcribed") !== "as_transcribed";

  return (
    <>
      <SettingsGroup title={t("lilo.settings.appearance")}>
        <ThemeSelector grouped />
        <AppLanguageSelector grouped />
      </SettingsGroup>
      <SettingsGroup title={t("lilo.settings.keys")}>
        <KeyRow
          id="transcribe"
          label={t("lilo.settings.talkKey")}
          hint={t("lilo.settings.talkHint")}
        />
        <KeyRow
          id="transcribe_with_post_process"
          label={t("lilo.settings.liloKey")}
          hint={t("lilo.settings.liloHint")}
        />
        <ShortcutActivationSetting grouped />
        {type() !== "linux" && <ShortcutInput shortcutId="cancel" grouped />}
      </SettingsGroup>
      <SettingsGroup title={t("settings.languages.title")}>
        <PreferredLanguages grouped />
        {speaksChinese && <ChineseScriptSetting grouped />}
      </SettingsGroup>
      <ModelSettingsCard />
    </>
  );
};

const Sound: React.FC<PageProps> = () => {
  const { t } = useTranslation();
  const { audioFeedbackEnabled } = useSettings();
  const [speak, setSpeak] = useState(readSpeak);

  return (
    <>
      <SettingsGroup title={t("settings.sound.title")}>
        <MicrophoneSelector grouped />
        <ChannelSelector grouped />
        <MuteWhileRecording grouped />
        <AlwaysOnMicrophone grouped />
      </SettingsGroup>
      <SettingsGroup title={t("lilo.settings.feedback")}>
        <ToggleSwitch
          grouped
          label={t("lilo.settings.speak")}
          description={t("lilo.settings.speakHint")}
          checked={speak}
          onChange={(on) => {
            setSpeak(on);
            saveSpeak(on);
            emit("lilo-config-changed");
          }}
        />
        <AudioFeedback grouped />
        <OutputDeviceSelector grouped disabled={!audioFeedbackEnabled} />
        <VolumeSlider disabled={!audioFeedbackEnabled} />
      </SettingsGroup>
    </>
  );
};

const Output: React.FC = () => {
  const { t } = useTranslation();
  return (
    <>
      <SettingsGroup title={t("settings.advanced.groups.output")}>
        <PasteMethodSetting grouped />
        <TypingToolSetting grouped />
        <ClipboardHandlingSetting grouped />
        <AutoSubmit grouped />
        <AppendTrailingSpace grouped />
      </SettingsGroup>
      <SettingsGroup title={t("settings.advanced.groups.transcription")}>
        <VoiceActivityDetection grouped />
        <LongFormChunking grouped />
        <FillerWordRemoval grouped />
        <CustomWords grouped />
      </SettingsGroup>
    </>
  );
};

const System: React.FC<PageProps> = ({ data, write }) => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();

  return (
    <>
      <SettingsGroup title={t("settings.advanced.groups.app")}>
        <AutostartToggle grouped />
        <StartHidden grouped />
        <ShowTrayIcon grouped />
        <ToggleSwitch
          grouped
          label={t("lilo.settings.idle")}
          description={t("lilo.settings.idleHint")}
          checked={data.idle}
          onChange={(on) => write("idle", on)}
        />
        <ShowOverlay grouped />
        <ModelUnloadTimeoutSetting grouped />
        <ExperimentalToggle grouped />
      </SettingsGroup>
      {getSetting("experimental_enabled") && (
        <SettingsGroup title={t("settings.advanced.groups.experimental")}>
          <PostProcessingToggle grouped />
          <KeyboardImplementationSelector grouped />
          <AccelerationSelector grouped />
          <LazyStreamClose grouped />
          <AirPodsMode grouped />
          <VadBackendSelector grouped />
          <LanguageDetection grouped />
        </SettingsGroup>
      )}
    </>
  );
};

const Data: React.FC = () => {
  const { t } = useTranslation();
  return (
    <SettingsGroup title={t("settings.advanced.groups.history")}>
      <HistoryLimit grouped />
      <RecordingRetentionPeriodSelector grouped />
      <SettingContainer
        title={t("settings.history.openFolder")}
        description={t("lilo.settings.recordingsHint")}
        grouped
      >
        <Button
          variant="secondary"
          onClick={() => commands.openRecordingsFolder()}
        >
          {t("lilo.settings.open")}
        </Button>
      </SettingContainer>
      <AppDataDirectory grouped />
      <LogDirectory grouped />
    </SettingsGroup>
  );
};

const About: React.FC = () => {
  const { t } = useTranslation();
  const [version, setVersion] = useState("");
  useEffect(() => {
    getVersion()
      .then(setVersion)
      .catch((e) => console.error("Failed to get app version:", e));
  }, []);

  return (
    <SettingsGroup title={t("settings.about.title")}>
      <SettingContainer
        title={t("settings.about.version.title")}
        description={t("settings.about.version.description")}
        grouped
      >
        {/* eslint-disable-next-line i18next/no-literal-string */}
        <span className="text-sm font-mono">v{version}</span>
      </SettingContainer>
      <ShowWhatsNewOnUpdate grouped />
      <SettingContainer
        title={t("settings.about.sourceCode.title")}
        description={t("settings.about.sourceCode.description")}
        grouped
      >
        <Button
          variant="secondary"
          onClick={() => openUrl("https://github.com/cjpais/Handy")}
        >
          {t("settings.about.sourceCode.button")}
        </Button>
      </SettingContainer>
      <SettingContainer
        title={t("settings.about.supportDevelopment.title")}
        description={t("settings.about.supportDevelopment.description")}
        grouped
      >
        <Button
          variant="secondary"
          onClick={() => openUrl("https://handy.computer/donate")}
        >
          {t("settings.about.supportDevelopment.button")}
        </Button>
      </SettingContainer>
    </SettingsGroup>
  );
};

/** Every setting, in a pop-up over whichever page is open. */
const LiloSettings: React.FC<
  PageProps & { debug: DebugHandlers; onClose: () => void }
> = ({ data, write, debug, onClose }) => {
  const { t } = useTranslation();
  const { getSetting } = useSettings();
  const [section, setSection] = useState<Section>("general");
  const dialog = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const shown = SECTIONS.filter(
    ({ id }) => id !== "debug" || getSetting("debug_mode"),
  );

  useEffect(() => {
    dialog.current?.focus();
  }, []);
  useEffect(() => {
    body.current?.scrollTo({ top: 0 });
  }, [section]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // Escape also cancels a shortcut capture; that one keeps the pop-up.
      if (
        e.key === "Escape" &&
        !e.defaultPrevented &&
        !dialog.current?.querySelector("[data-capturing]")
      ) {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  return (
    <div
      className="lshade"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={dialog}
        className="lset"
        role="dialog"
        aria-modal="true"
        aria-label={t("lilo.tabs.settings")}
        tabIndex={-1}
      >
        <div className="lsetnav">
          <div className="lsethead">{t("lilo.tabs.settings")}</div>
          {shown.map(({ id, Icon }) => (
            <button
              key={id}
              type="button"
              aria-pressed={section === id}
              onClick={() => setSection(id)}
            >
              <Icon size={17} aria-hidden="true" />
              {t(`lilo.settings.sections.${id}`)}
            </button>
          ))}
          <div className="lsetfoot">
            <UpdateChecker />
            <NoticeChip />
          </div>
        </div>
        <div className="lsetmain">
          <button
            type="button"
            className="lghost lsetclose"
            aria-label={t("lilo.window.close")}
            onClick={onClose}
          >
            <X size={18} aria-hidden="true" />
          </button>
          {section !== "model" && (
            <h2 className="lsettitle">
              {t(`lilo.settings.sections.${section}`)}
            </h2>
          )}
          <div
            ref={body}
            className={`lsetbody ${section === "model" ? "fill" : ""}`}
          >
            <InlineDescriptions.Provider value={true}>
              {section === "general" && <General />}
              {section === "sound" && <Sound data={data} write={write} />}
              {section === "model" && (
                <ModelsSettings
                  onChangeLanguages={() => setSection("general")}
                />
              )}
              {section === "output" && <Output />}
              {section === "system" && <System data={data} write={write} />}
              {section === "island" && <ThemePage />}
              {section === "data" && <Data />}
              {section === "about" && <About />}
              {section === "debug" && <DebugSettings {...debug} />}
            </InlineDescriptions.Provider>
          </div>
        </div>
      </div>
    </div>
  );
};

export default LiloSettings;

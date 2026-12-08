import { useState } from "react";
import {
  Activity,
  AudioLines,
  Bell,
  BellOff,
  BookOpen,
  Captions,
  Clapperboard,
  Cpu,
  Film,
  FolderKanban,
  Home,
  Languages,
  Menu,
  Mic,
  Plus,
  Settings,
  Sliders,
  Sparkles,
  X,
} from "lucide-react";
import { UI_COPY } from "../i18n/strings";
import { NavTab, StudioSubTab, UiLang } from "../types";
import { BrowserNotificationPermission } from "../utils/notifications";

interface NavShellProps {
  activeTab: NavTab;
  studioSubTab: StudioSubTab;
  onSelectTab: (tab: NavTab) => void;
  onSelectStudioSubTab: (sub: StudioSubTab) => void;
  uiLang: UiLang;
  onToggleUiLang: () => void;
  onTriggerImport: () => void;
  activeQueueCount: number;
  notificationPermission: BrowserNotificationPermission;
  onNotificationButtonClick: () => void;
}

interface SidebarNavItem {
  id: string;
  label: string;
  icon: typeof Home;
  tab: NavTab;
  subTab?: StudioSubTab;
  badge?: number;
}

export function NavShell({
  activeTab,
  studioSubTab,
  onSelectTab,
  onSelectStudioSubTab,
  uiLang,
  onToggleUiLang,
  onTriggerImport,
  activeQueueCount,
  notificationPermission,
  onNotificationButtonClick,
}: NavShellProps) {
  const copy = UI_COPY[uiLang];
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const sidebarItems: SidebarNavItem[] = [
    {
      id: "dashboard",
      label: uiLang === "km" ? "ផ្ទាំងគ្រប់គ្រង" : "Dashboard",
      icon: Home,
      tab: "home",
    },
    {
      id: "translator",
      label: uiLang === "km" ? "បកប្រែវីដេអូ" : "Video Translator",
      icon: Languages,
      tab: "studio",
      subTab: "translate",
    },
    {
      id: "recap",
      label: uiLang === "km" ? "សម្រាយរឿង AI" : "Story Recap",
      icon: BookOpen,
      tab: "studio",
      subTab: "recap",
    },
    {
      id: "subtitles",
      label: uiLang === "km" ? "កែអក្សររត់" : "Subtitle Editor",
      icon: Captions,
      tab: "studio",
      subTab: "subtitles",
    },
    {
      id: "voice",
      label: uiLang === "km" ? "ស្ទូឌីយោសំឡេង AI" : "AI Voice Studio",
      icon: Mic,
      tab: "studio",
      subTab: "voice",
    },
    {
      id: "separation",
      label: uiLang === "km" ? "បំបែកសំឡេង" : "Audio Separation",
      icon: AudioLines,
      tab: "separation",
    },
    {
      id: "mixer",
      label: uiLang === "km" ? "លាយសំឡេង" : "Audio Mixer",
      icon: Sliders,
      tab: "mixer",
    },
    {
      id: "export",
      label: uiLang === "km" ? "នាំចេញវីដេអូ" : "Video Export",
      icon: Film,
      tab: "studio",
      subTab: "render",
    },
    {
      id: "projects",
      label: uiLang === "km" ? "គម្រោង" : "Projects",
      icon: FolderKanban,
      tab: "projects",
    },
    {
      id: "queue",
      label: uiLang === "km" ? "ជួរការងារ" : "Task Queue",
      icon: Activity,
      tab: "queue",
      badge: activeQueueCount > 0 ? activeQueueCount : undefined,
    },
    {
      id: "providers",
      label: uiLang === "km" ? "អ្នកផ្ដល់ AI" : "AI Providers",
      icon: Cpu,
      tab: "providers",
    },
    {
      id: "settings",
      label: uiLang === "km" ? "ការកំណត់" : "Settings",
      icon: Settings,
      tab: "settings",
    },
  ];

  const mobileBottomItems: SidebarNavItem[] = [
    { id: "dashboard", label: copy.nav.home, icon: Home, tab: "home" },
    {
      id: "projects",
      label: copy.nav.projects,
      icon: FolderKanban,
      tab: "projects",
      badge: activeQueueCount > 0 ? activeQueueCount : undefined,
    },
    {
      id: "studio",
      label: copy.nav.studio,
      icon: Sparkles,
      tab: "studio",
      subTab: studioSubTab,
    },
    {
      id: "mixer",
      label: uiLang === "km" ? "សំឡេង" : "Audio",
      icon: Sliders,
      tab: "mixer",
    },
    {
      id: "providers",
      label: uiLang === "km" ? "AI" : "Providers",
      icon: Cpu,
      tab: "providers",
    },
  ];

  const isItemActive = (item: SidebarNavItem) => {
    if (item.tab === "studio" && item.subTab) {
      return activeTab === "studio" && studioSubTab === item.subTab;
    }
    return activeTab === item.tab;
  };

  const handleNavClick = (item: SidebarNavItem) => {
    if (item.subTab) {
      onSelectStudioSubTab(item.subTab);
    }
    onSelectTab(item.tab);
    setMobileMenuOpen(false);
  };

  return (
    <>
      {/* Top App Bar */}
      <header className="sticky top-0 z-30 border-b border-[#2A1F47] bg-[#0B0714]/95 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1440px] items-center justify-between gap-3 px-4 py-3 sm:px-6">
          {/* Left: Mobile Menu Toggle + Brand Wordmark */}
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              className="md:hidden inline-flex h-9 w-9 items-center justify-center rounded-xl border border-[#2A1F47] bg-[#160F29] text-purple-200 hover:border-purple-400/50"
            >
              {mobileMenuOpen ? (
                <X className="h-4 w-4" />
              ) : (
                <Menu className="h-4 w-4" />
              )}
            </button>

            <button
              type="button"
              onClick={() => onSelectTab("home")}
              className="flex items-center gap-2.5 text-left whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-purple-400"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-gradient-to-br from-purple-600/30 to-fuchsia-600/20 border border-purple-500/40 text-purple-300 shadow-sm shadow-purple-900/40">
                <Clapperboard className="h-4 w-4" />
              </span>
              <span className="text-xs font-bold tracking-tight text-white sm:text-sm md:text-base">
                <span className="sm:hidden">TRANSLATOR PRO</span>
                <span className="hidden sm:inline">AI VIDEO TRANSLATOR PRO</span>
              </span>
            </button>
          </div>

          {/* Right Controls: Notification Bell + Language Switch + Primary Action */}
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onNotificationButtonClick}
              title={
                notificationPermission === "granted"
                  ? uiLang === "km"
                    ? "ការជូនដំណឹងត្រូវបានបើក"
                    : "Browser notifications enabled"
                  : uiLang === "km"
                    ? "បើកការជូនដំណឹងពេលរួចរាល់"
                    : "Enable render notifications"
              }
              aria-label={
                notificationPermission === "granted"
                  ? "Browser notifications enabled"
                  : "Enable browser notifications"
              }
              className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                notificationPermission === "granted"
                  ? "border-purple-400/40 bg-[#160F29] text-purple-200 hover:bg-[#21163D]"
                  : "border-amber-400/40 bg-amber-500/10 text-amber-200 hover:bg-amber-500/20"
              }`}
            >
              {notificationPermission === "denied" ||
              notificationPermission === "unsupported" ? (
                <BellOff className="h-3.5 w-3.5" />
              ) : (
                <Bell className="h-3.5 w-3.5" />
              )}
              <span className="hidden sm:inline">
                {notificationPermission === "granted"
                  ? uiLang === "km"
                    ? "ជូនដំណឹង: បើក"
                    : "Alerts On"
                  : uiLang === "km"
                    ? "បើកជូនដំណឹង"
                    : "Enable Alerts"}
              </span>
            </button>

            <button
              type="button"
              onClick={onToggleUiLang}
              title={uiLang === "km" ? "KM · ខ្មែរ" : "EN · English"}
              aria-label={
                uiLang === "km" ? "Switch to English" : "ប្ដូរទៅភាសាខ្មែរ"
              }
              className="inline-flex min-h-[38px] items-center justify-center rounded-xl border border-[#2A1F47] bg-[#160F29] px-2.5 sm:px-3 py-1.5 text-xs font-semibold text-purple-200 transition-colors hover:border-purple-400/50 hover:bg-[#21163D] whitespace-nowrap shrink-0"
            >
              <span
                className="sm:hidden text-base leading-none"
                aria-hidden="true"
              >
                🌏
              </span>
              <span className="hidden sm:inline">
                {uiLang === "km" ? "KM · ខ្មែរ" : "EN · English"}
              </span>
            </button>

            <button
              type="button"
              onClick={onTriggerImport}
              title={copy.startNew}
              aria-label={copy.startNew}
              className="inline-flex min-h-[38px] items-center justify-center gap-1.5 rounded-xl bg-gradient-to-r from-purple-500 to-fuchsia-500 px-2.5 sm:px-3.5 py-2 text-xs font-bold text-white shadow-sm shadow-purple-900/40 transition-all hover:from-purple-400 hover:to-fuchsia-400 whitespace-nowrap shrink-0"
            >
              <span
                className="sm:hidden text-base leading-none"
                aria-hidden="true"
              >
                📁
              </span>
              <Plus className="hidden sm:block h-4 w-4" />
              <span className="hidden sm:inline">{copy.startNew}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Slide-Down Full 12-Item Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-x-0 top-[63px] bottom-16 z-40 overflow-y-auto border-b border-[#2A1F47] bg-[#0F091D]/98 p-4 backdrop-blur-xl md:hidden">
          <div className="grid grid-cols-2 gap-2">
            {sidebarItems.map((item) => {
              const Icon = item.icon;
              const active = isItemActive(item);
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleNavClick(item)}
                  className={`flex items-center justify-between rounded-xl px-3 py-2.5 text-xs font-medium transition-colors ${
                    active
                      ? "bg-purple-500/20 text-purple-200 border border-purple-400/40"
                      : "bg-[#160F29] text-slate-300 border border-[#2A1F47] hover:text-white"
                  }`}
                >
                  <span className="flex items-center gap-2 truncate">
                    <Icon
                      className={`h-4 w-4 shrink-0 ${
                        active ? "text-purple-300" : "text-slate-400"
                      }`}
                    />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="font-mono-num text-[11px] font-bold text-fuchsia-300">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Desktop Left Navigation Rail (12 Integrated Modules) */}
      <aside className="hidden md:flex fixed left-0 top-[63px] bottom-0 z-20 w-[228px] flex-col justify-between overflow-y-auto border-r border-[#2A1F47] bg-[#0F091D] px-3 py-4">
        <nav aria-label="Main Navigation" className="space-y-1">
          {sidebarItems.map((item) => {
            const Icon = item.icon;
            const active = isItemActive(item);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item)}
                className={`flex w-full min-h-[38px] items-center justify-between rounded-xl px-3 py-2 text-[13px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? "bg-purple-500/20 text-purple-100 border border-purple-400/40 shadow-sm shadow-purple-950/50"
                    : "text-slate-300 hover:bg-[#18102E] hover:text-white border border-transparent"
                }`}
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      active ? "text-purple-300" : "text-slate-400"
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span className="rounded-md bg-fuchsia-500/20 px-1.5 py-0.5 font-mono-num text-[11px] font-semibold text-fuchsia-300">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="mt-4 rounded-xl border border-[#2A1F47] bg-[#160F29] p-3 text-xs text-slate-400">
          <p className="font-semibold text-purple-200">AI TRANSLATOR PRO</p>
          <p className="mt-0.5 leading-relaxed text-[11px] text-slate-400">
            FFmpeg · Whisper · Demucs · Multi-AI
          </p>
        </div>
      </aside>

      {/* Mobile Fixed 5-Tab Bottom Navigation */}
      <nav
        aria-label="Mobile Bottom Navigation"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-[#2A1F47] bg-[#0F091D]/95 backdrop-blur-md md:hidden pb-safe"
      >
        <div className="grid grid-cols-5 h-16 items-center">
          {mobileBottomItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.tab;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => handleNavClick(item)}
                className={`relative flex min-h-[44px] flex-col items-center justify-center gap-1 px-1 transition-colors ${
                  active
                    ? "text-purple-300"
                    : "text-slate-400 hover:text-slate-200"
                }`}
              >
                <Icon className="h-5 w-5" />
                <span className="truncate max-w-[68px] text-[10px] font-medium tracking-tight">
                  {item.label}
                </span>
                {item.badge !== undefined && (
                  <span className="absolute right-3 top-1.5 font-mono-num text-[10px] font-bold text-fuchsia-400">
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </nav>
    </>
  );
}

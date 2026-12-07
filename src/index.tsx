import {
  DialogButton,
  Field,
  Focusable,
  GamepadEvent,
  type NavEntryPositionPreferences,
  PanelSection,
  PanelSectionRow,
  staticClasses,
} from "@decky/ui";
import { callable, definePlugin, toaster } from "@decky/api";
import { CSSProperties, FocusEvent, useEffect, useMemo, useRef, useState } from "react";
import { FaArrowLeft, FaListUl, FaSyncAlt } from "react-icons/fa";

type BuildField = { label: string; value: string };
type Character = {
  id: string;
  name: string;
  faction: string;
  color?: string;
  builds: { fields: BuildField[] }[];
};
type Sheet = {
  title: string;
  notes: string;
  factions: string[];
  characters: Character[];
  updated_at?: number;
};
type Tab = { key: string; gid: string; label: string; shortLabel?: string };
type Data = { tabs: Tab[]; sheets: Record<string, Sheet>; errors: string[] };

const getData = callable<[], Data>("get_data");
const refresh = callable<[], Data>("refresh");

// 빠른 접근 메뉴(...)를 닫았다 열어도 데이터·화면·스크롤·포커스를 유지하기 위해 모듈 변수에 기억한다.
type ViewState = {
  data?: Data;
  tabKey?: string;
  characterId?: string;
  showNotes: boolean;
  listFocusKey?: string;
  listScrollTop: number;
  detailCharId?: string;
  detailFocusKey?: string;
  detailScrollTop: number;
};

const viewState: ViewState = {
  showNotes: false,
  listScrollTop: 0,
  detailScrollTop: 0,
};

const pre: CSSProperties = { whiteSpace: "pre-wrap", wordBreak: "keep-all" };
const FOCUSABLE = "button, [tabindex]";
const RESTORE_DELAYS = [0, 60, 150, 240];
const RESTORE_GUARD_MS = 320;
const PREFER_PREFERRED_CHILD = (4 as unknown) as NavEntryPositionPreferences;

const PLUGIN_STYLES = `
@keyframes zzz-spin {
  from { transform: rotate(0deg); }
  to { transform: rotate(360deg); }
}
.zzz-tab-active {
  background-color: rgba(26, 159, 255, 0.35) !important;
  box-shadow: inset 0 0 0 1.5px #1a9fff !important;
  color: #ffffff !important;
  font-weight: 700 !important;
}
.zzz-tab-active.gpfocus,
.zzz-tab-active:focus {
  background-color: #ffffff !important;
  color: #0e141b !important;
  box-shadow: inset 0 0 0 2px #1a9fff !important;
}
`;

function formatTime(ts?: number) {
  if (!ts) return "";
  const d = new Date(ts * 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getMonth() + 1}/${d.getDate()} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function findScrollContainer(root: HTMLElement | null): HTMLElement | null {
  if (!root) return null;
  let fallback: HTMLElement | null = null;
  for (let node = root.parentElement; node; node = node.parentElement) {
    const style = window.getComputedStyle(node);
    const overflowY = style.overflowY;
    const scrollableStyle =
      overflowY === "auto" || overflowY === "scroll" || overflowY === "overlay";
    if (scrollableStyle && node.scrollHeight > node.clientHeight + 1) {
      return node;
    }
    if (!fallback && scrollableStyle) {
      fallback = node;
    }
    if (!fallback && node.scrollTop > 0) {
      fallback = node;
    }
  }
  return fallback;
}

function focusByKey(root: HTMLElement | null, key?: string): HTMLElement | null {
  if (!root || !key) return null;
  const target = root.querySelector<HTMLElement>(`[data-zzz-focus="${key}"]`);
  if (!target) return null;
  const focusEl = target.matches(FOCUSABLE)
    ? target
    : target.querySelector<HTMLElement>(FOCUSABLE) ?? target;
  focusEl.focus({ preventScroll: true });
  return target;
}

function restorePosition(
  root: HTMLElement | null,
  focusKey: string | undefined,
  scrollTop: number,
  centerIfNoScroll = false,
) {
  if (!root) return;
  const scroller = findScrollContainer(root);
  const target = focusByKey(root, focusKey);
  if (scroller && scrollTop > 0) {
    scroller.scrollTop = scrollTop;
  } else if (target && centerIfNoScroll) {
    target.scrollIntoView({ block: "center" });
  } else if (scroller && scrollTop === 0) {
    scroller.scrollTop = 0;
  }
}

function readFocusKeyFromEvent(e: FocusEvent<HTMLElement>): string | undefined {
  const target = e.target as HTMLElement | null;
  return target?.closest<HTMLElement>("[data-zzz-focus]")?.getAttribute("data-zzz-focus") ?? undefined;
}

type ColorGroup = { color: string; characters: Character[] };

function groupByColor(characters: Character[]): ColorGroup[] {
  const groups: ColorGroup[] = [];
  for (const ch of characters) {
    const color = ch.color || "";
    const last = groups[groups.length - 1];
    if (!last || last.color !== color) {
      groups.push({ color, characters: [ch] });
    } else {
      last.characters.push(ch);
    }
  }
  return groups;
}

function CharacterDetail({ character, onBack }: { character: Character; onBack: () => void }) {
  const ref = useRef<HTMLDivElement>(null);
  const restoringRef = useRef(false);

  const isSameChar = viewState.detailCharId === character.id;
  const initialFocusKey = isSameChar ? viewState.detailFocusKey || "back" : "back";
  const initialScrollTop = isSameChar ? viewState.detailScrollTop : 0;

  useEffect(() => {
    viewState.detailCharId = character.id;
    if (!isSameChar) {
      viewState.detailFocusKey = "back";
      viewState.detailScrollTop = 0;
    }

    restoringRef.current = true;
    const apply = () => {
      if (!restoringRef.current) return;
      restorePosition(ref.current, initialFocusKey, initialScrollTop, false);
    };
    const timers = [
      ...RESTORE_DELAYS.map((ms) => setTimeout(apply, ms)),
      setTimeout(() => {
        restoringRef.current = false;
      }, RESTORE_GUARD_MS),
    ];

    const scroller = findScrollContainer(ref.current);
    const onScroll = () => {
      if (restoringRef.current || !scroller) return;
      viewState.detailScrollTop = scroller.scrollTop;
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });

    return () => {
      timers.forEach(clearTimeout);
      scroller?.removeEventListener("scroll", onScroll);
      if (!restoringRef.current && scroller) {
        viewState.detailScrollTop = scroller.scrollTop;
      }
    };
  }, [character.id]);

  const stopRestoring = () => {
    restoringRef.current = false;
  };

  const trackFocus = (key: string) => {
    if (restoringRef.current) return;
    viewState.detailFocusKey = key;
  };

  // B 버튼: Decky 플러그인 목록 대신 시트 메인(캐릭터 목록)으로 돌아간다.
  const onCancel = (e: GamepadEvent) => {
    e.stopPropagation();
    e.preventDefault();
    onBack();
  };

  return (
    <div
      ref={ref}
      onFocusCapture={(e) => {
        const key = readFocusKeyFromEvent(e);
        if (key) trackFocus(key);
      }}
    >
      <Focusable
        onCancelButton={onCancel}
        onCancelActionDescription="목록으로"
        onGamepadDirection={stopRestoring}
        onButtonDown={stopRestoring}
        navEntryPreferPosition={PREFER_PREFERRED_CHILD}
      >
        <PanelSection>
          <PanelSectionRow>
            <Focusable
              flow-children="horizontal"
              style={{ display: "flex", justifyContent: "flex-start", width: "100%" }}
            >
              <div data-zzz-focus="back">
                <DialogButton
                  preferredFocus={initialFocusKey === "back"}
                  onGamepadFocus={() => trackFocus("back")}
                  onClick={onBack}
                  style={{
                    width: "auto",
                    minWidth: 0,
                    padding: "5px 12px",
                    fontSize: "12px",
                    display: "inline-flex",
                    alignItems: "center",
                    gap: "6px",
                  }}
                >
                  <FaArrowLeft size={11} />
                  <span>목록으로</span>
                </DialogButton>
              </div>
            </Focusable>
          </PanelSectionRow>
        </PanelSection>
        {character.builds.map((build, i) => (
          <PanelSection
            key={i}
            title={
              character.builds.length > 1 ? `${character.name} (세팅 ${i + 1})` : character.name
            }
          >
            {build.fields.map((f, fi) => {
              const fieldKey = `field-${i}-${fi}`;
              return (
                <PanelSectionRow key={`${f.label}-${fi}`}>
                  <div data-zzz-focus={fieldKey}>
                    <Field
                      label={f.label}
                      description={<div style={pre}>{f.value}</div>}
                      focusable
                      preferredFocus={initialFocusKey === fieldKey}
                      onGamepadFocus={() => trackFocus(fieldKey)}
                      bottomSeparator="standard"
                      childrenLayout="below"
                    />
                  </div>
                </PanelSectionRow>
              );
            })}
          </PanelSection>
        ))}
      </Focusable>
    </div>
  );
}

function CharacterListView({
  data,
  activeKey,
  sheet,
  loading,
  showNotes,
  onRefresh,
  onSelectTab,
  onToggleNotes,
  onSelectCharacter,
}: {
  data: Data;
  activeKey?: string;
  sheet?: Sheet;
  loading: boolean;
  showNotes: boolean;
  onRefresh: () => void;
  onSelectTab: (key: string) => void;
  onToggleNotes: () => void;
  onSelectCharacter: (id: string) => void;
}) {
  const listRef = useRef<HTMLDivElement>(null);
  const restoringRef = useRef(false);

  const initialFocusKey = viewState.listFocusKey;
  const initialScrollTop = viewState.listScrollTop;

  const groups = useMemo(() => (sheet ? groupByColor(sheet.characters) : []), [sheet]);

  useEffect(() => {
    const hasSavedPos = Boolean(initialFocusKey || initialScrollTop > 0);
    if (hasSavedPos) {
      restoringRef.current = true;
      const apply = () => {
        if (!restoringRef.current) return;
        restorePosition(listRef.current, initialFocusKey, initialScrollTop, initialScrollTop === 0);
      };
      const timers = [
        ...RESTORE_DELAYS.map((ms) => setTimeout(apply, ms)),
        setTimeout(() => {
          restoringRef.current = false;
        }, RESTORE_GUARD_MS),
      ];

      const scroller = findScrollContainer(listRef.current);
      const onScroll = () => {
        if (restoringRef.current || !scroller) return;
        viewState.listScrollTop = scroller.scrollTop;
      };
      scroller?.addEventListener("scroll", onScroll, { passive: true });

      return () => {
        timers.forEach(clearTimeout);
        scroller?.removeEventListener("scroll", onScroll);
        if (!restoringRef.current && scroller) {
          viewState.listScrollTop = scroller.scrollTop;
        }
      };
    }

    const scroller = findScrollContainer(listRef.current);
    const onScroll = () => {
      if (!scroller) return;
      viewState.listScrollTop = scroller.scrollTop;
    };
    scroller?.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      scroller?.removeEventListener("scroll", onScroll);
      if (scroller) {
        viewState.listScrollTop = scroller.scrollTop;
      }
    };
  }, []);

  const stopRestoring = () => {
    restoringRef.current = false;
  };

  const trackFocus = (key: string) => {
    if (restoringRef.current) return;
    viewState.listFocusKey = key;
  };

  return (
    <div
      ref={listRef}
      onFocusCapture={(e) => {
        const key = readFocusKeyFromEvent(e);
        if (key) trackFocus(key);
      }}
    >
      <style>{PLUGIN_STYLES}</style>
      <Focusable
        onGamepadDirection={stopRestoring}
        onButtonDown={stopRestoring}
        navEntryPreferPosition={PREFER_PREFERRED_CHILD}
      >
        <PanelSection>
          <PanelSectionRow>
            <Focusable
              flow-children="horizontal"
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: "8px",
                width: "100%",
              }}
            >
              <span style={{ fontSize: "12px", opacity: 0.7 }}>
                {sheet ? `갱신: ${formatTime(sheet.updated_at)}` : "아직 받아온 데이터가 없어요."}
              </span>
              <div data-zzz-focus="refresh" style={{ marginLeft: "auto" }}>
                <DialogButton
                  preferredFocus={initialFocusKey === "refresh"}
                  onGamepadFocus={() => trackFocus("refresh")}
                  onClick={onRefresh}
                  disabled={loading}
                  style={{
                    width: "auto",
                    minWidth: "34px",
                    height: "30px",
                    padding: "0 9px",
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                  }}
                >
                  <FaSyncAlt
                    size={13}
                    style={loading ? { animation: "zzz-spin 0.9s linear infinite" } : undefined}
                  />
                </DialogButton>
              </div>
            </Focusable>
          </PanelSectionRow>

          <PanelSectionRow>
            <Focusable
              flow-children="horizontal"
              style={{ display: "flex", gap: "6px", width: "100%" }}
            >
              {data.tabs.map((tab) => {
                const isActive = tab.key === activeKey;
                const tabFocusKey = `tab-${tab.key}`;
                return (
                  <div key={tab.key} data-zzz-focus={tabFocusKey} style={{ flex: 1, minWidth: 0 }}>
                    <DialogButton
                      className={isActive ? "zzz-tab-active" : undefined}
                      preferredFocus={initialFocusKey === tabFocusKey}
                      onGamepadFocus={() => trackFocus(tabFocusKey)}
                      onClick={() => {
                        viewState.listFocusKey = tabFocusKey;
                        viewState.listScrollTop = 0;
                        const scroller = findScrollContainer(listRef.current);
                        if (scroller) scroller.scrollTop = 0;
                        onSelectTab(tab.key);
                      }}
                      style={{
                        width: "100%",
                        minWidth: 0,
                        padding: "6px 4px",
                        fontSize: "13px",
                      }}
                    >
                      {tab.shortLabel || tab.label}
                    </DialogButton>
                  </div>
                );
              })}
            </Focusable>
          </PanelSectionRow>

          {sheet?.notes && (
            <PanelSectionRow>
              <div data-zzz-focus="notes" style={{ width: "100%" }}>
                <DialogButton
                  preferredFocus={initialFocusKey === "notes"}
                  onGamepadFocus={() => trackFocus("notes")}
                  onClick={onToggleNotes}
                  style={{ width: "100%", padding: "6px 10px", fontSize: "13px" }}
                >
                  {showNotes ? "공통 안내 접기" : "공통 안내 보기"}
                </DialogButton>
              </div>
            </PanelSectionRow>
          )}
          {sheet?.notes && showNotes && (
            <PanelSectionRow>
              <div data-zzz-focus="notes-body">
                <Field
                  label={sheet.title}
                  description={<div style={pre}>{sheet.notes}</div>}
                  focusable
                  preferredFocus={initialFocusKey === "notes-body"}
                  onGamepadFocus={() => trackFocus("notes-body")}
                  childrenLayout="below"
                />
              </div>
            </PanelSectionRow>
          )}
        </PanelSection>

        {groups.length > 0 && (
          <PanelSection>
            {groups.map((group, gi) => (
              <div key={`${group.color || "none"}-${gi}`}>
                <div
                  style={{
                    height: "3px",
                    borderRadius: "2px",
                    backgroundColor: group.color || "rgba(255, 255, 255, 0.22)",
                    opacity: 0.9,
                    margin: gi === 0 ? "2px 0 8px" : "12px 0 8px",
                  }}
                />
                {group.characters.map((c) => {
                  const charFocusKey = `char-${c.id}`;
                  return (
                    <PanelSectionRow key={c.id}>
                      <div data-zzz-focus={charFocusKey} style={{ width: "100%" }}>
                        <DialogButton
                          preferredFocus={initialFocusKey === charFocusKey}
                          onGamepadFocus={() => trackFocus(charFocusKey)}
                          onClick={() => {
                            viewState.listFocusKey = charFocusKey;
                            const scroller = findScrollContainer(listRef.current);
                            if (scroller) viewState.listScrollTop = scroller.scrollTop;
                            onSelectCharacter(c.id);
                          }}
                          style={{
                            width: "100%",
                            padding: "8px 12px",
                            display: "flex",
                            alignItems: "center",
                            justifyContent: "flex-start",
                            gap: "10px",
                            textAlign: "left",
                          }}
                        >
                          <span
                            style={{
                              width: "4px",
                              height: "16px",
                              borderRadius: "2px",
                              backgroundColor: c.color || "rgba(255, 255, 255, 0.3)",
                              flexShrink: 0,
                            }}
                          />
                          <span
                            style={{
                              overflow: "hidden",
                              textOverflow: "ellipsis",
                              whiteSpace: "nowrap",
                            }}
                          >
                            {c.name}
                          </span>
                        </DialogButton>
                      </div>
                    </PanelSectionRow>
                  );
                })}
              </div>
            ))}
          </PanelSection>
        )}
      </Focusable>
    </div>
  );
}

function Content() {
  const [data, setData] = useState<Data | undefined>(viewState.data);
  const [loadError, setLoadError] = useState<string>();
  const [loading, setLoading] = useState(false);
  const [tabKey, setTabKey] = useState(viewState.tabKey);
  const [characterId, setCharacterId] = useState(viewState.characterId);
  const [showNotes, setShowNotes] = useState(viewState.showNotes);

  const loadInitial = () => {
    setLoadError(undefined);
    getData()
      .then((res) => {
        viewState.data = res;
        setData(res);
        if (res.tabs.some((t) => !res.sheets[t.key])) onRefresh();
      })
      .catch((e) => {
        setLoadError(String(e));
      });
  };

  // 최초 로드 시(또는 누락된 탭이 있을 때) 저장된 데이터를 읽고 필요하면 바로 받아 온다.
  useEffect(() => {
    if (viewState.data && viewState.data.tabs.every((t) => viewState.data?.sheets[t.key])) {
      return;
    }
    loadInitial();
  }, []);

  useEffect(() => {
    viewState.tabKey = tabKey;
    viewState.characterId = characterId;
    viewState.showNotes = showNotes;
  }, [tabKey, characterId, showNotes]);

  const onRefresh = async () => {
    setLoading(true);
    try {
      const res = await refresh();
      viewState.data = res;
      setData(res);
      setLoadError(undefined);
      if (res.errors.length) {
        toaster.toast({ title: "일부 새로고침 실패", body: res.errors.join("\n") });
      } else {
        toaster.toast({ title: "ZZZ 세팅 시트", body: "최신 시트를 불러왔어요." });
      }
    } catch (e) {
      toaster.toast({ title: "새로고침 실패", body: String(e) });
    } finally {
      setLoading(false);
    }
  };

  if (!data) {
    return (
      <PanelSection>
        <PanelSectionRow>
          {loadError ? (
            <div style={pre}>불러오기 실패: {loadError}</div>
          ) : (
            "불러오는 중..."
          )}
        </PanelSectionRow>
        {loadError && (
          <PanelSectionRow>
            <DialogButton onClick={loadInitial} style={{ width: "100%" }}>
              다시 시도
            </DialogButton>
          </PanelSectionRow>
        )}
      </PanelSection>
    );
  }

  const activeKey = tabKey ?? data.tabs[0]?.key;
  const sheet = activeKey ? data.sheets[activeKey] : undefined;
  const character = sheet?.characters.find((c) => c.id === characterId);

  if (sheet && character) {
    return (
      <CharacterDetail
        character={character}
        onBack={() => {
          viewState.detailCharId = undefined;
          viewState.detailFocusKey = undefined;
          viewState.detailScrollTop = 0;
          setCharacterId(undefined);
        }}
      />
    );
  }

  return (
    <CharacterListView
      data={data}
      activeKey={activeKey}
      sheet={sheet}
      loading={loading}
      showNotes={showNotes}
      onRefresh={onRefresh}
      onSelectTab={(nextKey) => {
        setTabKey(nextKey);
        setCharacterId(undefined);
      }}
      onToggleNotes={() => setShowNotes((prev) => !prev)}
      onSelectCharacter={(id) => {
        viewState.detailCharId = id;
        viewState.detailFocusKey = "back";
        viewState.detailScrollTop = 0;
        setCharacterId(id);
      }}
    />
  );
}

export default definePlugin(() => {
  return {
    name: "ZZZ Setting Sheet",
    titleView: <div className={staticClasses.Title}>ZZZ 세팅 시트</div>,
    content: <Content />,
    icon: <FaListUl />,
  };
});

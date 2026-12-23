import { RefObject, JSX } from 'preact';
import {
  useMemo,
  useRef,
  useCallback,
  useState,
  useEffect,
} from 'preact/hooks';

import {
  createCalendarDate,
  dateToCalendarDate,
} from '@/calendar/calendarSystem';
import { useEventActivation } from '@/components/common/useEventActivation';
import ViewHeader from '@/components/common/ViewHeader';
import { GridContextMenu } from '@/components/contextMenu';
import { useExpandedEvents } from '@/hooks/useExpandedEvents';
import { useLocale } from '@/locale';
import { useDragForView } from '@/plugins/dragBridge';
import {
  Event,
  MonthEventDragState,
  ViewType,
  ICalendarApp,
  YearViewConfig,
} from '@/types';
import {
  hasEventChanged,
  scrollbarTakesSpace,
  dateToZonedDateTime,
} from '@/utils';

import { FixedWeekDragPreviewOverlay } from './FixedWeekDragPreviewOverlay';
import { FixedWeekMonthRow } from './FixedWeekMonthRow';
import {
  buildEffectiveFixedWeekMonthsData,
  buildFixedWeekMonthsData,
  createFixedWeekDragPreviewEvent,
  FixedWeekMonthData,
  getEventDayRange,
  getEventsForYearDate,
  getFixedWeekLabels,
  getFixedWeekTotalColumns,
} from './utils';
import { YearEventOverlayHost } from './YearEventOverlayHost';

/** The grid's minimum width when no column width is configured. */
const DEFAULT_FIXED_GRID_MIN_WIDTH = 1352;

interface FixedWeekYearViewProps {
  app: ICalendarApp;
  calendarRef: RefObject<HTMLDivElement>;
  useEventDetailPanel?: boolean;
  config?: YearViewConfig;
  selectedEventId?: string | null;
  onEventSelect?: (eventId: string | null) => void;
  detailPanelEventId?: string | null;
  onDetailPanelToggle?: (eventId: string | null) => void;
}

export const FixedWeekYearView = ({
  app,
  calendarRef,
  useEventDetailPanel,
  config,
  selectedEventId: propSelectedEventId,
  onEventSelect: propOnEventSelect,
  detailPanelEventId: propDetailPanelEventId,
  onDetailPanelToggle: propOnDetailPanelToggle,
}: FixedWeekYearViewProps) => {
  const { t, locale, getWeekDaysLabels } = useLocale();
  const currentDate = app.getCurrentDate();
  const calendarSystem = app.state.calendarSystem;
  const currentYear = dateToCalendarDate(currentDate, calendarSystem).year;
  const rawEvents = app.getEvents();
  const appTimeZone = app.timeZone;
  const yearRange = useMemo(
    () => ({
      start: createCalendarDate(currentYear, 0, 1, calendarSystem),
      end: new Date(
        createCalendarDate(currentYear + 1, 0, 1, calendarSystem).getTime() - 1
      ),
    }),
    [currentYear, calendarSystem]
  );
  const displayEvents = useExpandedEvents(
    rawEvents,
    yearRange.start,
    yearRange.end,
    appTimeZone
  );
  const startOfWeek = config?.startOfWeek ?? 1;

  // Refs for synchronized scrolling
  const weekLabelsRef = useRef<HTMLDivElement>(null);
  const monthLabelsRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);

  // State for scrollbar dimensions (to sync padding)
  const [scrollbarWidth, setScrollbarWidth] = useState(0);
  const [scrollbarHeight, setScrollbarHeight] = useState(0);

  const [isMobile, setIsMobile] = useState(() =>
    typeof window === 'undefined' ? false : window.innerWidth < 768
  );

  // State for event selection and detail panel
  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(
    null
  );
  const [internalDetailPanelEventId, setInternalDetailPanelEventId] = useState<
    string | null
  >(null);

  const hasScrollbarSpace = useMemo(() => scrollbarTakesSpace(), []);

  const selectedEventId =
    propSelectedEventId === undefined
      ? internalSelectedId
      : propSelectedEventId;
  const detailPanelEventId =
    propDetailPanelEventId === undefined
      ? internalDetailPanelEventId
      : propDetailPanelEventId;

  const setSelectedEventId = useCallback(
    (id: string | null) => {
      if (propOnEventSelect) {
        propOnEventSelect(id);
      } else {
        setInternalSelectedId(id);
      }
    },
    [propOnEventSelect]
  );

  const setDetailPanelEventId = useCallback(
    (id: string | null) => {
      if (propOnDetailPanelToggle) {
        propOnDetailPanelToggle(id);
      } else {
        setInternalDetailPanelEventId(id);
      }
    },
    [propOnDetailPanelToggle]
  );

  const [newlyCreatedEventId, setNewlyCreatedEventId] = useState<string | null>(
    null
  );

  // Auto-open the detail panel when a new event is created so the user can
  // immediately edit it. Mirrors the legacy CalendarEvent behaviour that
  // opened the panel via the newlyCreatedEventId effect.
  useEffect(() => {
    if (!newlyCreatedEventId) return;
    setSelectedEventId(newlyCreatedEventId);
    setDetailPanelEventId(newlyCreatedEventId);
    setNewlyCreatedEventId(null);
  }, [newlyCreatedEventId, setSelectedEventId, setDetailPanelEventId]);

  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    date: Date;
  } | null>(null);
  const [eventContextMenu, setEventContextMenu] = useState<{
    x: number;
    y: number;
    event: Event;
  } | null>(null);
  const isEditable = app.canMutateFromUI();

  const handleContextMenu = useCallback(
    (e: MouseEvent, date: Date) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isEditable) return;
      setContextMenu({ x: e.clientX, y: e.clientY, date });
    },
    [isEditable]
  );

  const handleSelectEvent = useEventActivation(
    app,
    isMobile,
    setSelectedEventId,
    setDetailPanelEventId
  );

  const handleEventContextMenu = useCallback(
    (e: MouseEvent, event: Event) => {
      e.preventDefault();
      e.stopPropagation();
      if (!isEditable) return;
      setEventContextMenu({ x: e.clientX, y: e.clientY, event });
    },
    [isEditable]
  );

  useEffect(() => {
    if (isEditable) return;
    setContextMenu(null);
  }, [isEditable]);

  useEffect(() => {
    const handleResize = () => setIsMobile(window.innerWidth < 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Click outside handler
  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      const target = e.target as HTMLElement;
      const clickedEvent = target.closest('[data-event-id]');
      const clickedPanel = target.closest('[data-event-detail-panel]');
      const clickedDialog = target.closest('[data-event-detail-dialog]');
      const clickedRangePicker = target.closest('[data-range-picker-popup]');
      const clickedCalendarPicker = target.closest(
        '[data-calendar-picker-dropdown]'
      );

      if (
        !clickedEvent &&
        !clickedPanel &&
        !clickedDialog &&
        !clickedRangePicker &&
        !clickedCalendarPicker
      ) {
        setSelectedEventId(null);
        setDetailPanelEventId(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  // Sync highlighted event from app state — scroll to it and select it
  const prevHighlightedEventId = useRef(app.state.highlightedEventId);

  const measureScrollbars = useCallback(() => {
    if (contentRef.current) {
      const el = contentRef.current;
      const hScrollbar = el.offsetHeight - el.clientHeight;
      const vScrollbar = el.offsetWidth - el.clientWidth;

      setScrollbarHeight(prev => (prev === hScrollbar ? prev : hScrollbar));
      setScrollbarWidth(prev => (prev === vScrollbar ? prev : vScrollbar));
    }
  }, []);

  useEffect(() => {
    const el = contentRef.current;
    if (!el) return;

    measureScrollbars();
    const observer = new ResizeObserver(() => {
      measureScrollbars();
    });

    observer.observe(el);
    return () => {
      observer.disconnect();
    };
  }, [measureScrollbars]);

  useEffect(() => {
    if (app.state.highlightedEventId) {
      setSelectedEventId(app.state.highlightedEventId);

      requestAnimationFrame(() => {
        const container = contentRef.current;
        if (!container) return;

        const el = container.querySelector(
          `[data-event-id="${app.state.highlightedEventId}"]`
        ) as HTMLElement | null;
        if (!el) return;

        const containerRect = container.getBoundingClientRect();
        const elRect = el.getBoundingClientRect();
        const targetTop =
          elRect.top -
          containerRect.top +
          container.scrollTop -
          container.clientHeight / 2 +
          elRect.height / 2;
        const targetLeft =
          elRect.left -
          containerRect.left +
          container.scrollLeft -
          container.clientWidth / 2 +
          elRect.width / 2;

        container.scrollTo({
          top: Math.max(0, targetTop),
          left: Math.max(0, targetLeft),
          behavior: 'smooth',
        });
      });
    } else if (prevHighlightedEventId.current) {
      setSelectedEventId(null);
    }
    prevHighlightedEventId.current = app.state.highlightedEventId;
  }, [app.state.highlightedEventId]);

  // Calculate the maximum number of columns required for the current year
  const totalColumns = useMemo(
    () => getFixedWeekTotalColumns(currentYear, startOfWeek, calendarSystem),
    [currentYear, startOfWeek, calendarSystem]
  );

  // Drag and Drop Hook
  const {
    handleMoveStart,
    handleResizeStart: _handleResizeStart,
    dragState,
    isDragging,
  } = useDragForView(app, {
    calendarRef,
    viewType: ViewType.YEAR,
    onEventsUpdate: (updateFunc, isResizing, source) => {
      const newEvents = updateFunc(rawEvents);

      // Build a Map for O(1) lookups — the previous O(N²) .find() in .filter()
      // caused ~100M string comparisons/tick with 10000 events.
      const prevMap = new Map(rawEvents.map(e => [e.id, e]));
      const eventsToUpdate = newEvents.filter(newEvent => {
        const old = prevMap.get(newEvent.id);
        return (
          old !== undefined &&
          old !== newEvent &&
          hasEventChanged(old, newEvent)
        );
      });

      if (eventsToUpdate.length > 0) {
        app.applyEventsChanges(
          {
            update: eventsToUpdate.map(e => ({ id: e.id, updates: e })),
          },
          isResizing,
          source
        );
      }
    },
    currentWeekStart: new Date(),
    events: rawEvents,
    onEventCreate: event => {
      app.addEvent(event);
    },
    onEventEdit: event => {
      setNewlyCreatedEventId(event.id);
    },
    isMobile,
  });
  const yearDragState = dragState as MonthEventDragState;

  // Get config value
  const showTimedEvents = config?.showTimedEventsInYearView ?? false;

  const getDayEvents = useCallback(
    (date: Date) => getEventsForYearDate(displayEvents, date, appTimeZone),
    [displayEvents, appTimeZone]
  );

  const handleCellClick = useCallback(
    (date: Date, e?: MouseEvent) => {
      const clickAction = config?.gridDateClick;

      if (typeof clickAction === 'function') {
        clickAction(date, getDayEvents(date), e);
        return;
      }

      if (clickAction === 'day-view') {
        app.setCurrentDate(date);
        app.changeView(ViewType.DAY);
        return;
      }

      if (clickAction === 'none') {
        return;
      }

      app.selectDate(date);
    },
    [config?.gridDateClick, getDayEvents, app]
  );

  // Handle double click on cell - route to custom config when provided,
  // otherwise preserve the existing create-event behavior.
  const handleCellDoubleClick = useCallback(
    (e: unknown, date: Date) => {
      const dblClickAction = config?.gridDateDoubleClick ?? 'create-event';

      if (typeof dblClickAction === 'function') {
        dblClickAction(date, getDayEvents(date), e as MouseEvent);
        return;
      }

      if (dblClickAction === 'day-view') {
        app.setCurrentDate(date);
        app.changeView(ViewType.DAY);
        return;
      }

      if (dblClickAction === 'none') {
        return;
      }

      // 'create-event' (default)
      if (!app.canMutateFromUI()) return;
      const writableCal = app
        .getCalendarRegistry()
        .getDefaultWritableCalendar();
      if (!writableCal) return;

      const startTime = new Date(date);
      startTime.setHours(9, 0, 0, 0);
      const endTime = new Date(date);
      endTime.setHours(10, 0, 0, 0);

      const newEvent: Event = {
        id: `event-${Date.now()}`,
        title: t('newEvent') || 'New Event',
        start: dateToZonedDateTime(startTime, appTimeZone),
        end: dateToZonedDateTime(endTime, appTimeZone),
        allDay: false,
        calendarId: writableCal.id,
      };
      app.addEvent(newEvent);
      setNewlyCreatedEventId(newEvent.id);
    },
    [config?.gridDateDoubleClick, getDayEvents, app, t, appTimeZone]
  );

  // Generate week header labels
  const weekLabels = useMemo(
    () =>
      getFixedWeekLabels({
        locale,
        totalColumns,
        startOfWeek,
        getWeekDaysLabels,
      }),
    [locale, totalColumns, startOfWeek, getWeekDaysLabels]
  );

  // Filter events for the current year (uses per-event cache via getEventDayRange)
  const yearEvents = useMemo(() => {
    const yearStartMs = createCalendarDate(
      currentYear,
      0,
      1,
      calendarSystem
    ).getTime();
    const yearEndMs =
      createCalendarDate(currentYear + 1, 0, 1, calendarSystem).getTime() - 1;

    const result: Event[] = [];
    for (let i = 0; i < displayEvents.length; i++) {
      const event = displayEvents[i];
      if (!event.start) continue;
      if (!showTimedEvents && !event.allDay) continue;
      const range = getEventDayRange(event, appTimeZone);
      if (range.startMs <= yearEndMs && range.endMsEod >= yearStartMs) {
        result.push(event);
      }
    }
    return result;
  }, [
    displayEvents,
    currentYear,
    showTimedEvents,
    appTimeZone,
    calendarSystem,
  ]);

  // Generate data for all 12 months with event segments
  const monthsData = useMemo<FixedWeekMonthData[]>(
    () =>
      buildFixedWeekMonthsData({
        calendarSystem,
        currentYear,
        locale,
        totalColumns,
        yearEvents,
        startOfWeek,
        appTimeZone,
      }),
    [
      currentYear,
      locale,
      totalColumns,
      yearEvents,
      startOfWeek,
      appTimeZone,
      calendarSystem,
    ]
  );

  const dragPreviewEvent = useMemo(
    () =>
      createFixedWeekDragPreviewEvent({
        isDragging,
        dragState: yearDragState,
        yearEvents,
        appTimeZone,
      }),
    [isDragging, yearDragState, yearEvents, appTimeZone]
  );

  const isMovePreviewActive =
    isDragging &&
    yearDragState.mode === 'move' &&
    !!dragPreviewEvent &&
    dragPreviewEvent.id === yearDragState.eventId;

  const effectiveMonthsData = useMemo(
    () =>
      buildEffectiveFixedWeekMonthsData({
        monthsData,
        dragPreviewEvent,
        isMovePreviewActive,
        currentYear,
        startOfWeek,
        appTimeZone,
        calendarSystem,
      }),
    [
      monthsData,
      dragPreviewEvent,
      isMovePreviewActive,
      currentYear,
      startOfWeek,
      appTimeZone,
      calendarSystem,
    ]
  );

  const monthHeightSignature = useMemo(
    () => effectiveMonthsData.map(month => month.minHeight).join(','),
    [effectiveMonthsData]
  );

  useEffect(() => {
    measureScrollbars();
  }, [measureScrollbars, monthHeightSignature]);

  // Handle scroll synchronization
  const handleContentScroll = useCallback(
    (e: JSX.TargetedEvent<HTMLDivElement, globalThis.Event>) => {
      const target = e.currentTarget;
      if (weekLabelsRef.current) {
        weekLabelsRef.current.scrollLeft = target.scrollLeft;
      }
      if (monthLabelsRef.current) {
        monthLabelsRef.current.scrollTop = target.scrollTop;
      }
    },
    []
  );

  const getCustomTitle = () => {
    const isAsianLocale = locale.startsWith('zh') || locale.startsWith('ja');
    return isAsianLocale
      ? `${currentYear}年`
      : `${new Intl.NumberFormat(locale, { useGrouping: false }).format(currentYear)}`;
  };

  // Day columns stretch to fill the view but never get narrower than this.
  // The CSS variable lets themes or `fixedWeekColumnWidth` widen them.
  const gridMinWidth = `calc(var(--df-year-fixed-column-width, ${
    DEFAULT_FIXED_GRID_MIN_WIDTH / totalColumns
  }px) * ${totalColumns})`;

  return (
    <div
      className='df-year-fixed'
      style={
        config?.fixedWeekColumnWidth
          ? ({
              '--df-year-fixed-column-width': `${config.fixedWeekColumnWidth}px`,
            } as JSX.CSSProperties)
          : undefined
      }
      onContextMenu={e => e.preventDefault()}
    >
      {/* Year Header */}
      <div className='df-year-fixed-header-span'>
        <ViewHeader
          calendar={app}
          viewType={ViewType.YEAR}
          currentDate={currentDate}
          customTitle={getCustomTitle()}
          onPrevious={() => {
            app.goToPrevious();
          }}
          onNext={() => {
            app.goToNext();
          }}
          onToday={() => {
            app.goToToday();
          }}
        />
      </div>

      {/* Corner - Fixed */}
      <div className='df-year-fixed-corner' />

      {/* Week Labels Header */}
      <div ref={weekLabelsRef} className='df-year-fixed-week-header'>
        <div
          className='df-year-fixed-week-header-inner'
          style={{ minWidth: `calc(${gridMinWidth} + ${scrollbarWidth}px)` }}
        >
          <div
            className='df-year-fixed-week-grid'
            style={{
              gridTemplateColumns: `repeat(${totalColumns}, minmax(0, 1fr))`,
              minWidth: gridMinWidth,
            }}
          >
            {weekLabels.map((label, i) => {
              const dayOfWeek = (i + startOfWeek) % 7;
              const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;
              return (
                <div
                  key={`label-${i}`}
                  className='df-year-fixed-week-label'
                  data-weekend={isWeekend ? 'true' : 'false'}
                >
                  {label}
                </div>
              );
            })}
          </div>
          {/* Spacer to compensate for vertical scrollbar in content area */}
          {scrollbarWidth > 0 && (
            <div
              className='df-year-fixed-week-spacer'
              data-scrollbar-space={hasScrollbarSpace ? 'true' : 'false'}
              style={{ width: `${scrollbarWidth}px` }}
            />
          )}
        </div>
      </div>

      {/* Month Labels Sidebar */}
      <div ref={monthLabelsRef} className='df-year-fixed-month-sidebar'>
        <div className='df-year-fixed-month-sidebar-inner'>
          {effectiveMonthsData.map(month => (
            <div
              key={month.monthIndex}
              className='df-year-fixed-month-label'
              style={{
                minHeight: `${month.minHeight}px`,
                transition: 'min-height 180ms cubic-bezier(0.22, 1, 0.36, 1)',
              }}
            >
              {month.monthName}
            </div>
          ))}
          {/* Spacer to compensate for horizontal scrollbar in content area */}
          {scrollbarHeight > 0 && (
            <div
              className='df-year-fixed-month-spacer'
              data-scrollbar-space={hasScrollbarSpace ? 'true' : 'false'}
              style={{ height: `${scrollbarHeight}px` }}
            />
          )}
        </div>
      </div>

      {/* Days Grid Content - Scrollable */}
      <div
        ref={contentRef}
        className='df-year-fixed-content'
        onScroll={handleContentScroll}
      >
        <div
          className='df-year-fixed-content-inner'
          style={{ minWidth: gridMinWidth, position: 'relative' }}
        >
          {effectiveMonthsData.map(monthData => (
            <FixedWeekMonthRow
              key={monthData.monthIndex}
              monthData={monthData}
              startOfWeek={startOfWeek}
              totalColumns={totalColumns}
              app={app}
              excludedEventId={
                isMovePreviewActive ? yearDragState.eventId : null
              }
              isDragging={isDragging}
              selectedEventId={selectedEventId}
              onSelectEvent={handleSelectEvent}
              onMoveStart={handleMoveStart}
              onContextMenuEvent={handleEventContextMenu}
              onSelectDate={handleCellClick}
              onCreateStart={handleCellDoubleClick}
              onContextMenu={handleContextMenu}
              appTimeZone={appTimeZone}
              isDraggable={isEditable}
              isMobile={isMobile}
            />
          ))}
          {isMovePreviewActive && dragPreviewEvent && (
            <FixedWeekDragPreviewOverlay
              dragPreviewEvent={dragPreviewEvent}
              monthsData={effectiveMonthsData}
              currentYear={currentYear}
              startOfWeek={startOfWeek}
              totalColumns={totalColumns}
              appTimeZone={appTimeZone}
              app={app}
            />
          )}
        </div>
      </div>
      {isEditable && contextMenu && (
        <GridContextMenu
          x={contextMenu.x}
          y={contextMenu.y}
          date={contextMenu.date}
          viewType={ViewType.YEAR}
          onClose={() => setContextMenu(null)}
          app={app}
          onCreateEvent={() => {
            const syntheticEvent = {
              preventDefault: () => {
                /* noop */
              },
              stopPropagation: () => {
                /* noop */
              },
              clientX: contextMenu.x,
              clientY: contextMenu.y,
            } as unknown;
            handleCellDoubleClick(syntheticEvent, contextMenu.date);
          }}
        />
      )}
      <YearEventOverlayHost
        app={app}
        events={rawEvents}
        selectedEventId={selectedEventId}
        detailPanelEventId={detailPanelEventId}
        onDetailPanelToggle={setDetailPanelEventId}
        onEventSelect={setSelectedEventId}
        eventContextMenu={eventContextMenu}
        onCloseContextMenu={() => setEventContextMenu(null)}
        useEventDetailPanel={useEventDetailPanel}
        isEditable={isEditable}
        calendarRef={calendarRef}
      />
    </div>
  );
};

import { RefObject } from 'preact';
import {
  useMemo,
  useRef,
  useEffect,
  useLayoutEffect,
  useState,
  useCallback,
} from 'preact/hooks';

import {
  createCalendarDate,
  dateToCalendarDate,
} from '@/calendar/calendarSystem';
import { useEventActivation } from '@/components/common/useEventActivation';
import ViewHeader from '@/components/common/ViewHeader';
import { GridContextMenu } from '@/components/contextMenu';
import {
  getEventDayRange,
  getEventsForYearDate,
  groupDaysIntoRows,
} from '@/components/yearView/utils';
import { YearEventOverlayHost } from '@/components/yearView/YearEventOverlayHost';
import { YearRowComponent } from '@/components/yearView/YearRowComponent';
import { useExpandedEvents } from '@/hooks/useExpandedEvents';
import { useLocale } from '@/locale';
import { useDragForView } from '@/plugins/dragBridge';
import {
  monthViewContainer,
  scrollContainer,
  scrollbarHide,
} from '@/styles/classNames';
import {
  Event,
  ViewType,
  MonthEventDragState,
  ICalendarApp,
  YearViewConfig,
} from '@/types';
import { dateToPlainDate, dateToZonedDateTime, hasEventChanged } from '@/utils';

export interface YearViewProps {
  app: ICalendarApp;
  calendarRef: RefObject<HTMLDivElement>;
  useEventDetailPanel?: boolean;
  config?: YearViewConfig;
  selectedEventId?: string | null;
  onEventSelect?: (eventId: string | null) => void;
  detailPanelEventId?: string | null;
  onDetailPanelToggle?: (eventId: string | null) => void;
}

export const DefaultYearView = ({
  app,
  calendarRef,
  useEventDetailPanel,
  config,
  selectedEventId: propSelectedEventId,
  onEventSelect: propOnEventSelect,
  detailPanelEventId: propDetailPanelEventId,
  onDetailPanelToggle: propOnDetailPanelToggle,
}: YearViewProps) => {
  const { t, locale } = useLocale();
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
  const scrollElementRef = useRef<HTMLDivElement>(null);
  // Stable bucket refs: reused when element refs are identical so YearRowComponent
  // memo comparator can bail out on rows whose events didn't change.
  const stableBucketsRef = useRef<Event[][]>([]);
  const MIN_YEAR_CELL_WIDTH = 80;

  const [columnsPerRow, setColumnsPerRow] = useState(7);
  const [isLayoutReady, setIsLayoutReady] = useState(false);
  const [isMobile, setIsMobile] = useState(() => {
    if (typeof window !== 'undefined') {
      return window.innerWidth < 768;
    }
    return false;
  });

  const [internalSelectedId, setInternalSelectedId] = useState<string | null>(
    null
  );
  const [internalDetailPanelEventId, setInternalDetailPanelEventId] = useState<
    string | null
  >(null);

  const selectedEventId =
    propSelectedEventId === undefined
      ? internalSelectedId
      : propSelectedEventId;
  const detailPanelEventId =
    propDetailPanelEventId === undefined
      ? internalDetailPanelEventId
      : propDetailPanelEventId;

  const [newlyCreatedEventId, setNewlyCreatedEventId] = useState<string | null>(
    null
  );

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

  // Auto-open the detail panel when a new event is created so the user can
  // immediately edit it.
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
  const isEditable = app.canMutateFromUI();

  const handleRowContextMenu = useCallback(
    (menu: { x: number; y: number; date: Date } | null) => {
      if (!isEditable) return;
      setContextMenu(menu);
    },
    [isEditable]
  );

  const [eventContextMenu, setEventContextMenu] = useState<{
    x: number;
    y: number;
    event: Event;
  } | null>(null);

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
    const handleClickOutside = (e: MouseEvent) => {
      if (e.button === 2) return; // Ignore right clicks

      const target = e.target as HTMLElement;

      const clickedEvent = target.closest('[data-event-id]');
      const clickedPanel = target.closest('[data-event-detail-panel]');
      const clickedDialog = target.closest('[data-event-detail-dialog]');
      const clickedRangePicker = target.closest('[data-range-picker-popup]');
      const clickedCalendarPicker = target.closest(
        '[data-calendar-picker-dropdown]'
      );
      const clickedContextMenu = target.closest('.df-context-menu');

      if (
        !clickedEvent &&
        !clickedPanel &&
        !clickedDialog &&
        !clickedRangePicker &&
        !clickedCalendarPicker &&
        !clickedContextMenu
      ) {
        setSelectedEventId(null);
        setDetailPanelEventId(null);
        setContextMenu(null);
      }
    };

    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const resizeTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useLayoutEffect(() => {
    const container = scrollElementRef.current;
    if (!container) return;

    const applyMeasuredLayout = (width: number) => {
      if (width <= 0) return;

      const cols = Math.max(1, Math.floor(width / MIN_YEAR_CELL_WIDTH));
      setColumnsPerRow(cols);
      setIsMobile(width < 768);
      setIsLayoutReady(true);
    };

    // Measure once immediately so first paint already uses the real container width.
    applyMeasuredLayout(container.clientWidth);

    const observer = new ResizeObserver(entries => {
      if (resizeTimeoutRef.current) clearTimeout(resizeTimeoutRef.current);

      resizeTimeoutRef.current = setTimeout(() => {
        const width = entries[0].contentRect.width;
        applyMeasuredLayout(width);
      }, 60);
    });

    observer.observe(container);
    return () => {
      observer.disconnect();
      if (resizeTimeoutRef.current) clearTimeout(resizeTimeoutRef.current);
    };
  }, []);

  // Sync highlighted event from app state
  const prevHighlightedEventId = useRef(app.state.highlightedEventId);

  useEffect(() => {
    if (app.state.highlightedEventId) {
      setSelectedEventId(app.state.highlightedEventId);

      requestAnimationFrame(() => {
        const container = scrollElementRef.current;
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

        container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
      });
    } else if (prevHighlightedEventId.current) {
      setSelectedEventId(null);
    }
    prevHighlightedEventId.current = app.state.highlightedEventId;
  }, [app.state.highlightedEventId]);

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
    [config?.gridDateDoubleClick, getDayEvents, app, t, app.timeZone]
  );

  // Generate all days for the current year
  const yearDays = useMemo(() => {
    const days: Date[] = [];
    const start = createCalendarDate(currentYear, 0, 1, calendarSystem);
    const end = createCalendarDate(currentYear + 1, 0, 0, calendarSystem);

    for (
      let day = new Date(start);
      day <= end;
      day = new Date(day.getFullYear(), day.getMonth(), day.getDate() + 1)
    ) {
      days.push(new Date(day));
    }
    return days;
  }, [currentYear, calendarSystem]);

  // Group days into rows
  const rows = useMemo(
    () => groupDaysIntoRows(yearDays, columnsPerRow),
    [yearDays, columnsPerRow]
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

  // Bucket events into rows in a single O(N + R) pass instead of O(N x R).
  // Most events span 1-2 weeks; we walk forward through rows from the first
  // overlap and stop once the event's end is past the row.
  const eventsByRow = useMemo(() => {
    const rowBoundaries = rows.map(rowDays => {
      if (rowDays.length === 0) return null;
      const firstDay = rowDays[0];
      const lastDay = rowDays.at(-1);
      if (!firstDay || !lastDay) return null;
      return {
        rowStartMs: new Date(
          firstDay.getFullYear(),
          firstDay.getMonth(),
          firstDay.getDate()
        ).getTime(),
        rowEndMs: new Date(
          lastDay.getFullYear(),
          lastDay.getMonth(),
          lastDay.getDate(),
          23,
          59,
          59,
          999
        ).getTime(),
      };
    });

    const newBuckets: Event[][] = rows.map(() => []);

    for (let i = 0; i < yearEvents.length; i++) {
      const event = yearEvents[i];
      const range = getEventDayRange(event, appTimeZone);
      for (let r = 0; r < rowBoundaries.length; r++) {
        const b = rowBoundaries[r];
        if (!b) continue;
        if (range.startMs > b.rowEndMs) continue;
        if (range.endMsEod < b.rowStartMs) break;
        newBuckets[r].push(event);
      }
    }

    // Stabilize: reuse previous bucket array ref when element refs are identical.
    // This lets YearRowComponent's memo comparator (which checks events===) bail
    // out for rows whose events didn't change during drag.
    const prev = stableBucketsRef.current;
    const stable = newBuckets.map((bucket, i) => {
      const prevBucket = prev[i];
      if (
        prevBucket &&
        prevBucket.length === bucket.length &&
        bucket.every((e, j) => e === prevBucket[j])
      ) {
        return prevBucket;
      }
      return bucket;
    });
    stableBucketsRef.current = stable;
    return stable;
  }, [rows, yearEvents, appTimeZone]);

  const dragPreviewEvent = useMemo(() => {
    if (
      !isDragging ||
      !yearDragState.eventId ||
      !yearDragState.startDate ||
      !yearDragState.endDate ||
      (yearDragState.mode !== 'move' && yearDragState.mode !== 'resize')
    ) {
      return null;
    }

    const baseEvent = yearEvents.find(
      event => event.id === yearDragState.eventId
    );
    if (!baseEvent) return null;

    return {
      ...baseEvent,
      start: baseEvent.allDay
        ? dateToPlainDate(yearDragState.startDate)
        : dateToZonedDateTime(yearDragState.startDate, appTimeZone),
      end: baseEvent.allDay
        ? dateToPlainDate(yearDragState.endDate)
        : dateToZonedDateTime(yearDragState.endDate, appTimeZone),
    } as Event;
  }, [
    isDragging,
    yearDragState.eventId,
    yearDragState.startDate,
    yearDragState.endDate,
    yearDragState.mode,
    yearEvents,
    appTimeZone,
  ]);

  const getCustomTitle = () => {
    const isAsianLocale = locale.startsWith('zh') || locale.startsWith('ja');
    return isAsianLocale
      ? `${currentYear}年`
      : `${new Intl.NumberFormat(locale, { useGrouping: false }).format(currentYear)}`;
  };

  return (
    <div className={monthViewContainer} onContextMenu={e => e.preventDefault()}>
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

      <div
        ref={scrollElementRef}
        className={`df-year-default-scroll ${scrollContainer} ${scrollbarHide}`}
      >
        <div
          className='df-year-default-rows'
          style={{
            opacity: isLayoutReady ? 1 : 0,
            transition: 'opacity 0.2s ease',
          }}
        >
          {rows.map((rowDays, index) => (
            <YearRowComponent
              key={index}
              rowDays={rowDays}
              events={eventsByRow[index]}
              columnsPerRow={columnsPerRow}
              app={app}
              locale={locale}
              isDragging={isDragging}
              dragState={yearDragState}
              dragPreviewEvent={dragPreviewEvent}
              onMoveStart={handleMoveStart}
              onSelectDate={handleCellClick}
              onCreateStart={handleCellDoubleClick}
              selectedEventId={selectedEventId}
              onSelectEvent={handleSelectEvent}
              onContextMenuEvent={handleEventContextMenu}
              onMoreEventsClick={app.onMoreEventsClick}
              onContextMenu={handleRowContextMenu}
              appTimeZone={appTimeZone}
              isDraggable={isEditable}
              isMobile={isMobile}
            />
          ))}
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
            if (contextMenu && contextMenu.date) {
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
            }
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

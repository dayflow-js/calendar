import { JSX, RefObject } from 'preact';
import {
  useState,
  useEffect,
  useMemo,
  useCallback,
  useRef,
  useLayoutEffect,
} from 'preact/hooks';

import {
  addCalendarMonths,
  startOfCalendarMonth,
} from '@/calendar/calendarSystem';
import { EventDetailPanelHost } from '@/components/calendarEvent/components/EventDetailPanelHost';
import { DayContent } from '@/components/dayView/DayContent';
import { RightPanel } from '@/components/dayView/RightPanel';
import {
  filterDayEvents,
  normalizeLayoutEvents,
  organizeAllDayEvents,
  calculateNewEventLayout,
  calculateDragLayout,
} from '@/components/dayView/util';
import { EventLayoutCalculator } from '@/components/eventLayout';
import { getWeekStart } from '@/components/weekView/util';
import { defaultDragConfig } from '@/core/config';
import { useCalendarDrop } from '@/hooks/useCalendarDrop';
import { useExpandedEvents } from '@/hooks/useExpandedEvents';
import { useResponsiveMonthConfig } from '@/hooks/virtualScroll';
import { useDragForView } from '@/plugins/dragBridge';
import {
  Event,
  DayViewProps,
  ViewType as DragViewType,
  WeekDayDragState,
} from '@/types';
import {
  formatTime,
  extractHourFromDate,
  generateSecondaryTimeSlots,
  getTimezoneDisplayLabel,
  getNowInTimeZone,
  getTodayInTimeZone,
  hasEventChanged,
} from '@/utils';

const DayView = ({
  app,
  config,
  useEventDetailPanel,
  calendarRef,
  switcherMode = 'buttons',
  selectedEventId: propSelectedEventId,
  onEventSelect: propOnEventSelect,
  onDateChange,
  detailPanelEventId: propDetailPanelEventId,
  onDetailPanelToggle: propOnDetailPanelToggle,
}: DayViewProps & { calendarRef: RefObject<HTMLDivElement> }) => {
  const events = app.getEvents();
  const { screenSize } = useResponsiveMonthConfig();
  const isMobile = screenSize !== 'desktop';
  const [isTouch, setIsTouch] = useState(false);

  // Configuration from the typed config object
  const {
    hourHeight: configHourHeight = defaultDragConfig.HOUR_HEIGHT,
    firstHour: configFirstHour = defaultDragConfig.FIRST_HOUR,
    lastHour: configLastHour = defaultDragConfig.LAST_HOUR,
    allDayHeight: configAllDayHeight = defaultDragConfig.ALL_DAY_HEIGHT,
    showAllDay = true,
    showHalfHourLines = false,
    timeFormat: configTimeFormat = '24h',
    secondaryTimeZone,
    showEventDots = true,
  } = config;

  const timeFormat = app.state.timeFormat ?? configTimeFormat;

  const HOUR_HEIGHT = configHourHeight;
  const FIRST_HOUR = configFirstHour;
  const LAST_HOUR = configLastHour;
  const ALL_DAY_HEIGHT = configAllDayHeight;

  const showStartOfDayLabel = !showAllDay;

  useEffect(() => {
    setIsTouch('ontouchstart' in window || navigator.maxTouchPoints > 0);
  }, []);

  const [currentTime, setCurrentTime] = useState<Date | null>(null);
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

  const selectedEvent = useMemo(
    () =>
      selectedEventId
        ? events.find(e => e.id === selectedEventId) ||
          // An occurrence of a series selects the series.
          events.find(e => e.id === selectedEventId.split('::')[0]) ||
          null
        : null,
    [selectedEventId, events]
  );

  const setSelectedEventId = (id: string | null) => {
    if (propOnEventSelect) {
      propOnEventSelect(id);
    } else {
      setInternalSelectedId(id);
    }
  };

  const setDetailPanelEventId = (id: string | null) => {
    if (propOnDetailPanelToggle) {
      propOnDetailPanelToggle(id);
    } else {
      setInternalDetailPanelEventId(id);
    }
  };

  const [newlyCreatedEventId, setNewlyCreatedEventId] = useState<string | null>(
    null
  );

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const currentDate = app.getCurrentDate();
  // const visibleMonthDate = app.getVisibleMonth();
  // Visible Month State
  const [visibleMonth, setVisibleMonth] = useState(currentDate);
  const prevDateRef = useRef(currentDate.getTime());

  if (currentDate.getTime() !== prevDateRef.current) {
    prevDateRef.current = currentDate.getTime();
    if (
      currentDate.getFullYear() !== visibleMonth.getFullYear() ||
      currentDate.getMonth() !== visibleMonth.getMonth()
    ) {
      setVisibleMonth(currentDate);
    }
  }

  const handleMonthChange = useCallback(
    (offset: number) => {
      setVisibleMonth(prev => {
        const next = addCalendarMonths(
          startOfCalendarMonth(prev, app.state.calendarSystem),
          offset,
          app.state.calendarSystem
        );
        app.setVisibleMonth(next);
        return next;
      });
    },
    [app]
  );

  // Sync highlighted event from app state
  const prevHighlightedEventId = useRef(app.state.highlightedEventId);

  useEffect(() => {
    const hasChanged =
      app.state.highlightedEventId !== prevHighlightedEventId.current;

    if (hasChanged) {
      if (app.state.highlightedEventId) {
        // setSelectedEventId is called here, but should be careful about loops if propOnEventSelect updates app state
        // In this case, highlight comes from app state, so just sync local selection
        setSelectedEventId(app.state.highlightedEventId);

        const currentEvents = app.getEvents();
        const event = currentEvents.find(
          e => e.id === app.state.highlightedEventId
        );
        if (event && !event.allDay) {
          const startHour = extractHourFromDate(event.start);
          const scrollContainer = calendarRef.current?.querySelector(
            '.df-calendar-content'
          );
          if (scrollContainer) {
            const top = (startHour - FIRST_HOUR) * HOUR_HEIGHT;
            requestAnimationFrame(() => {
              scrollContainer.scrollTo({
                top: Math.max(0, top - 100),
                behavior: 'smooth',
              });
            });
          }
        }
      } else if (
        prevHighlightedEventId.current &&
        selectedEventId === prevHighlightedEventId.current
      ) {
        setSelectedEventId(null);
      }
    }
    prevHighlightedEventId.current = app.state.highlightedEventId;
  }, [app.state.highlightedEventId, FIRST_HOUR, HOUR_HEIGHT, calendarRef, app]);

  // References
  const allDayRowRef = useRef<HTMLDivElement>(null);
  const timeGridRef = useRef<HTMLDivElement>(null);

  // Calculate the week start time for the current date
  const currentWeekStart = useMemo(
    () => getWeekStart(currentDate),
    [currentDate]
  );

  const appTimeZone = app.timeZone;

  // Events for the current date
  const dayRange = useMemo(() => {
    const start = new Date(currentDate);
    start.setHours(0, 0, 0, 0);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    return { start, end };
  }, [currentDate]);
  const displayEvents = useExpandedEvents(
    events,
    dayRange.start,
    dayRange.end,
    appTimeZone
  );
  const currentDayEvents = useMemo(
    () =>
      filterDayEvents(
        displayEvents,
        currentDate,
        currentWeekStart,
        appTimeZone
      ),
    [displayEvents, currentDate, currentWeekStart, appTimeZone]
  );

  // Prepare events for layout calculation
  const layoutEvents = useMemo(
    () => normalizeLayoutEvents(currentDayEvents, currentDate, appTimeZone),
    [currentDayEvents, currentDate, appTimeZone]
  );

  // Calculate event layouts
  const eventLayouts = useMemo(
    () =>
      EventLayoutCalculator.calculateDayEventLayouts(layoutEvents, {
        viewType: 'day',
      }),
    [layoutEvents]
  );

  // Organize all-day events into rows to avoid overlap
  const organizedAllDayEvents = useMemo(
    () =>
      organizeAllDayEvents(currentDayEvents, app.state.allDaySortComparator),
    [currentDayEvents, app.state.allDaySortComparator]
  );

  const allDayAreaHeight = useMemo(() => {
    if (organizedAllDayEvents.length === 0) return ALL_DAY_HEIGHT;
    const maxRow = Math.max(...organizedAllDayEvents.map(e => e.row));
    return (maxRow + 1) * ALL_DAY_HEIGHT;
  }, [organizedAllDayEvents, ALL_DAY_HEIGHT]);

  const sidebarWidth = secondaryTimeZone && !isMobile ? 88 : isMobile ? 48 : 80;

  const handleEventsUpdate = useCallback(
    (
      updateFunc: (events: Event[]) => Event[],
      _isResizing?: boolean,
      source?: 'drag' | 'resize'
    ) => {
      const prevEvents = currentDayEvents;
      const newEvents = updateFunc(prevEvents);

      const prevMap = new Map(prevEvents.map(e => [e.id, e]));
      const newSet = new Set(newEvents.map(e => e.id));

      const eventsToDelete = prevEvents.filter(e => !newSet.has(e.id));
      const eventsToAdd = newEvents.filter(e => !prevMap.has(e.id));
      // Reference equality short-circuits hasEventChanged for unchanged events
      const eventsToUpdate = newEvents.filter(e => {
        const old = prevMap.get(e.id);
        return old !== undefined && old !== e && hasEventChanged(old, e);
      });

      // Apply batched changes.
      // Non-drag updates notify onEventBatchChange; drag/resize persistence is
      // handled separately via onEventDrop/onEventResize.
      app.applyEventsChanges(
        {
          delete: eventsToDelete.map(e => e.id),
          add: eventsToAdd,
          update: eventsToUpdate.map(e => ({ id: e.id, updates: e })),
        },
        undefined,
        source
      );
    },
    [currentDayEvents, app]
  );

  const handleEventCreate = useCallback(
    (event: Event) => {
      if (isMobile) {
        app.onMobileEventDetailToggle(event);
      } else {
        app.addEvent(event);
        setNewlyCreatedEventId(event.id);
      }
    },
    [isMobile, app]
  );

  const handleEventEdit = useCallback(() => {
    /* noop */
  }, []);

  const handleCalculateNewEventLayout = useCallback(
    (targetDay: number, startHour: number, endHour: number) =>
      calculateNewEventLayout(
        targetDay,
        startHour,
        endHour,
        currentDate,
        layoutEvents,
        appTimeZone
      ),
    [currentDate, layoutEvents, appTimeZone]
  );

  const handleCalculateDragLayout = useCallback(
    (
      draggedEvent: Event,
      targetDay: number,
      targetStartHour: number,
      targetEndHour: number
    ) =>
      calculateDragLayout(
        draggedEvent,
        targetDay,
        targetStartHour,
        targetEndHour,
        currentDate,
        layoutEvents,
        appTimeZone
      ),
    [currentDate, layoutEvents, appTimeZone]
  );

  const dragOptions = useMemo(
    () => ({
      calendarRef,
      allDayRowRef: showAllDay ? allDayRowRef : undefined,
      timeGridRef,
      viewType: DragViewType.DAY,
      onEventsUpdate: handleEventsUpdate,
      onEventCreate: handleEventCreate,
      onEventEdit: handleEventEdit,
      currentWeekStart,
      events: currentDayEvents,
      calculateNewEventLayout: handleCalculateNewEventLayout,
      calculateDragLayout: handleCalculateDragLayout,
      TIME_COLUMN_WIDTH: sidebarWidth,
      isMobile,
      HOUR_HEIGHT,
      FIRST_HOUR,
      LAST_HOUR,
    }),
    [
      calendarRef,
      showAllDay,
      handleEventsUpdate,
      handleEventCreate,
      handleEventEdit,
      currentWeekStart,
      currentDayEvents,
      handleCalculateNewEventLayout,
      handleCalculateDragLayout,
      sidebarWidth,
      isMobile,
      HOUR_HEIGHT,
      FIRST_HOUR,
      LAST_HOUR,
    ]
  );

  // Use drag functionality provided by the plugin
  const {
    handleMoveStart,
    handleCreateStart,
    handleResizeStart,
    handleCreateAllDayEvent,
    dragState,
    isDragging,
  } = useDragForView(app, dragOptions);

  const handleTouchStart = (e: TouchEvent, dayIndex: number) => {
    if (!isMobile && !isTouch) return;
    const touch = e.touches[0];
    const clientX = touch.clientX;
    const clientY = touch.clientY;
    const target = e.currentTarget as HTMLElement;

    longPressTimerRef.current = setTimeout(() => {
      const rect = (calendarRef.current as HTMLElement)
        ?.querySelector('.df-calendar-content')
        ?.getBoundingClientRect();

      if (!rect) return;
      const container = (calendarRef.current as HTMLElement)?.querySelector(
        '.df-calendar-content'
      );
      const scrollTop = container ? container.scrollTop : 0;
      const relativeY = clientY - rect.top + scrollTop;
      const clickedHour = FIRST_HOUR + relativeY / HOUR_HEIGHT;

      const mockEvent = {
        preventDefault: () => {
          /* noop */
        },
        stopPropagation: () => {
          /* noop */
        },
        touches: [{ clientX, clientY }],
        changedTouches: [{ clientX, clientY }],
        target: target,
        currentTarget: target,
        cancelable: true,
      } as unknown as TouchEvent;

      handleCreateStart?.(mockEvent, dayIndex, clickedHour);
    }, 500);
  };

  const handleTouchEnd = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handleTouchMove = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  // Use calendar drop functionality
  const { handleDrop, handleDragOver } = useCalendarDrop({
    app,
    onEventCreated: (event: Event) => {
      setNewlyCreatedEventId(event.id);
    },
  });

  // Event handling functions
  const handleEventUpdate = (updatedEvent: Event) =>
    app.updateEvent(updatedEvent.id, updatedEvent);

  const handleEventDelete = (eventId: string) => app.deleteEvent(eventId);

  const timeSlots = Array.from(
    { length: Math.max(1, LAST_HOUR - FIRST_HOUR) },
    (_, i) => ({
      hour: i + FIRST_HOUR,
      label: formatTime(i + FIRST_HOUR, 0, timeFormat),
    })
  );

  const secondaryTimeSlots = useMemo(
    () =>
      secondaryTimeZone
        ? generateSecondaryTimeSlots(
            timeSlots,
            secondaryTimeZone,
            timeFormat,
            currentDate,
            appTimeZone
          )
        : undefined,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [secondaryTimeZone, timeFormat, FIRST_HOUR, currentDate, appTimeZone]
  );

  const primaryTzLabel = useMemo(
    () =>
      secondaryTimeZone
        ? getTimezoneDisplayLabel(appTimeZone, currentDate)
        : undefined,
    [secondaryTimeZone, appTimeZone, currentDate]
  );

  const secondaryTzLabel = useMemo(
    () =>
      secondaryTimeZone
        ? getTimezoneDisplayLabel(secondaryTimeZone, currentDate)
        : undefined,
    [secondaryTimeZone, currentDate]
  );

  // Date selection handling
  const handleDateSelect = useCallback(
    (date: Date) => {
      const nextDate = new Date(
        date.getFullYear(),
        date.getMonth(),
        date.getDate()
      );
      app.setCurrentDate(nextDate);
      setVisibleMonth(startOfCalendarMonth(nextDate, app.state.calendarSystem));
    },
    [app]
  );
  // Check if it is today in app timezone
  const isToday = useMemo(() => {
    const todayLocal = getTodayInTimeZone(appTimeZone);
    return currentDate.toDateString() === todayLocal.toDateString();
  }, [currentDate, appTimeZone]);

  // Sync scroll on mount
  useLayoutEffect(() => {
    if (config.scrollToCurrentTime) {
      const scrollContainer = calendarRef.current?.querySelector(
        '.df-calendar-content'
      );
      if (scrollContainer) {
        const now = getNowInTimeZone(appTimeZone);
        const hour = now.getHours() + now.getMinutes() / 60;
        const containerHeight = (scrollContainer as HTMLElement).clientHeight;

        scrollContainer.scrollTop = Math.max(
          0,
          (hour - FIRST_HOUR) * HOUR_HEIGHT - containerHeight / 2
        );
      }
    }
  }, [appTimeZone, config.scrollToCurrentTime, FIRST_HOUR, HOUR_HEIGHT]); // Run on mount and timezone changes

  // Timer
  useEffect(() => {
    setCurrentTime(getNowInTimeZone(appTimeZone));
    const timer = setInterval(
      () => setCurrentTime(getNowInTimeZone(appTimeZone)),
      60_000
    );
    return () => clearInterval(timer);
  }, [appTimeZone]);

  return (
    <div
      className='df-day-view'
      style={{ '--df-hour-height': `${HOUR_HEIGHT}px` } as JSX.CSSProperties}
    >
      <DayContent
        showHalfHourLines={showHalfHourLines}
        app={app}
        currentDate={currentDate}
        currentWeekStart={currentWeekStart}
        events={events}
        currentDayEvents={currentDayEvents}
        organizedAllDayEvents={organizedAllDayEvents}
        allDayAreaHeight={allDayAreaHeight}
        timeSlots={timeSlots}
        eventLayouts={eventLayouts}
        isToday={isToday}
        currentTime={currentTime}
        selectedEventId={selectedEventId}
        setSelectedEventId={setSelectedEventId}
        newlyCreatedEventId={newlyCreatedEventId}
        setNewlyCreatedEventId={setNewlyCreatedEventId}
        detailPanelEventId={detailPanelEventId}
        setDetailPanelEventId={setDetailPanelEventId}
        dragState={dragState as WeekDayDragState | null}
        isDragging={isDragging}
        handleMoveStart={
          handleMoveStart as (e: MouseEvent | TouchEvent, event: Event) => void
        }
        handleResizeStart={
          handleResizeStart as (
            e: MouseEvent | TouchEvent,
            event: Event,
            direction: string
          ) => void
        }
        handleCreateStart={
          handleCreateStart as (
            e: MouseEvent | TouchEvent,
            dayIndex: number,
            hour: number
          ) => void
        }
        handleCreateAllDayEvent={
          handleCreateAllDayEvent as (
            e: MouseEvent | TouchEvent,
            dayIndex: number
          ) => void
        }
        handleTouchStart={handleTouchStart}
        handleTouchEnd={handleTouchEnd}
        handleTouchMove={handleTouchMove}
        handleDragOver={handleDragOver}
        handleDrop={handleDrop}
        handleEventUpdate={handleEventUpdate}
        handleEventDelete={handleEventDelete}
        onDateChange={onDateChange}
        useEventDetailPanel={useEventDetailPanel}
        calendarRef={calendarRef}
        allDayRowRef={allDayRowRef}
        timeGridRef={timeGridRef}
        switcherMode={switcherMode}
        isMobile={isMobile}
        isTouch={isTouch}
        setDraftEvent={event => app.onMobileEventDetailToggle(event)}
        setIsDrawerOpen={isOpen => {
          if (!isOpen) app.onMobileEventDetailToggle(null);
        }}
        ALL_DAY_HEIGHT={ALL_DAY_HEIGHT}
        HOUR_HEIGHT={HOUR_HEIGHT}
        FIRST_HOUR={FIRST_HOUR}
        LAST_HOUR={LAST_HOUR}
        showAllDay={showAllDay}
        showStartOfDayLabel={showStartOfDayLabel}
        timeFormat={timeFormat}
        secondaryTimeSlots={secondaryTimeSlots}
        primaryTzLabel={primaryTzLabel}
        secondaryTzLabel={secondaryTzLabel}
        appTimeZone={appTimeZone}
      />
      <RightPanel
        app={app}
        currentDate={currentDate}
        visibleMonth={visibleMonth}
        currentDayEvents={currentDayEvents}
        selectedEvent={selectedEvent}
        setSelectedEvent={e => setSelectedEventId(e ? e.id : null)}
        handleMonthChange={handleMonthChange}
        handleDateSelect={handleDateSelect}
        switcherMode={switcherMode}
        timeFormat={timeFormat}
        showEventDots={showEventDots}
        appTimeZone={appTimeZone}
        calendarRef={calendarRef}
      />
      <EventDetailPanelHost
        detailPanelEventId={detailPanelEventId}
        events={events}
        calendarRef={calendarRef}
        useEventDetailPanel={useEventDetailPanel}
        isMobile={isMobile}
        onEventUpdate={handleEventUpdate}
        onEventDelete={handleEventDelete}
        onEventSelect={setSelectedEventId}
        onDetailPanelToggle={setDetailPanelEventId}
        app={app}
      />
    </div>
  );
};

export default DayView;

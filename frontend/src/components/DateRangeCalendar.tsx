import { DayPicker, type DateRange } from 'react-day-picker';
import { de } from 'date-fns/locale/de';
import 'react-day-picker/dist/style.css';

export type { DateRange };

interface DateRangeCalendarProps {
  start: Date;
  end: Date;
  onSelect: (range: DateRange | undefined) => void;
}

export default function DateRangeCalendar({ start, end, onSelect }: DateRangeCalendarProps) {
  return (
    <DayPicker
      mode="range"
      defaultMonth={start}
      selected={{ from: start, to: end }}
      onSelect={onSelect}
      locale={de}
      numberOfMonths={1}
      pagedNavigation
      showOutsideDays
    />
  );
}

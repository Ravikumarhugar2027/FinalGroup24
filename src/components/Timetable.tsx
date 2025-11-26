import React from 'react';
import type { TimetableData, TimetableSlot } from '../types';

interface TimetableProps {
    timetable: TimetableData;
    days: string[];
    periods: number[];
    highlightTeacherName?: string;
}

const TimetableSlotCard: React.FC<{ slot: TimetableSlot; highlightTeacherName?: string }> = React.memo(({ slot, highlightTeacherName }) => {
    const isFree = !slot.teacher;

    const baseClasses = "p-3 rounded-lg h-full flex flex-col justify-between text-xs md:text-sm transition-transform duration-200 hover:scale-105 relative";
    const colorClasses = slot.isSubstitute 
        ? "bg-amber-100 text-amber-800 border-l-4 border-amber-500"
        : isFree
            ? "bg-gray-100 text-gray-500"
            : "bg-indigo-100 text-indigo-800";

    const teacherNames = slot.teacher
        ? slot.teacher.split('/').map((t) => t.trim())
        : [];
    const isHighlighted = highlightTeacherName ? teacherNames.includes(highlightTeacherName) : false;
    const highlightClasses = isHighlighted
        ? " ring-2 ring-offset-2 ring-emerald-500 bg-emerald-50 shadow-md"
        : "";

    return (
        <div className={`${baseClasses} ${colorClasses} ${highlightClasses}`}>
            <div>
                <p className="font-bold">{slot.subject}</p>
                <p>{slot.class}</p>
            </div>
            {slot.teacher && (
                <div className="mt-2 pt-2 border-t border-current/20">
                    <p className="font-semibold">
                        {slot.isSubstitute ? `${slot.teacher} (${slot.subject})` : slot.teacher}
                    </p>
                    {slot.isSubstitute && slot.originalTeacher && (
                        <p className="text-xs italic text-amber-600">(for {slot.originalTeacher})</p>
                    )}
                </div>
            )}
            {isHighlighted && (
                <span className="absolute -top-1 -right-1 px-2 py-0.5 rounded-full bg-emerald-500 text-white text-[10px] font-semibold shadow">
                    Your period
                </span>
            )}
        </div>
    );
});


const periodTimings: Record<number, string> = {
    1: '09:00-09:55',
    2: '09:55-10:50',
    3: '11:10-12:05',
    4: '12:05-01:00',
    5: '01:55-02:50',
    6: '03:00-03:55',
    7: '03:55-04:45',
};

const Timetable: React.FC<TimetableProps> = ({ timetable, days, periods, highlightTeacherName }) => {
    return (
        <div className="overflow-x-auto">
            <div className="grid gap-2" style={{ gridTemplateColumns: `auto repeat(${periods.length}, minmax(120px, 1fr))` }}>
                {/* Header Row */}
                <div className="font-bold text-center p-2 sticky left-0 z-10 bg-white/80 backdrop-blur-sm"></div>
                {periods.map(period => (
                    <div
                        key={period}
                        className="font-bold text-center p-2 text-brand-dark sticky top-0 z-10 bg-white/80 backdrop-blur-sm"
                    >
                        <div>P{period}</div>
                        <div className="text-xs text-gray-500">{periodTimings[period]}</div>
                    </div>
                ))}

                {/* Data Rows */}
                {days.map(day => (
                    <React.Fragment key={day}>
                        <div className="font-bold text-center p-2 text-brand-dark sticky left-0 z-10 bg-white/80 backdrop-blur-sm flex items-center justify-center">
                            {day}
                        </div>
                        {periods.map((period, periodIndex) => (
                            <div key={`${day}-${period}`} className="p-1">
                                <TimetableSlotCard slot={timetable[day][periodIndex]} highlightTeacherName={highlightTeacherName} />
                            </div>
                        ))}
                    </React.Fragment>
                ))}
            </div>
        </div>
    );
};

export default React.memo(Timetable);

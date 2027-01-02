import { RhythmSelect } from "./Rhythm";

interface RallySettingsProps {
    everyDays: number | null;
    onEveryDaysChange: (value: number | null) => void;
}

export function RallySettings({ everyDays, onEveryDaysChange }: RallySettingsProps) {
    return (
        <div className="space-y-1">
            <RhythmSelect
                id="rallyEveryDays"
                label="New Rally"
                everyDays={everyDays}
                onChange={onEveryDaysChange}
            />
            <p className="text-xs text-muted-foreground">
                How often the next Rally starts by itself.
            </p>
        </div>
    );
}

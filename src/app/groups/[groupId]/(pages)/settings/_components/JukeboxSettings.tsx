import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RhythmSelect } from "./Rhythm";

interface JukeboxSettingsProps {
    everyDays: number | null;
    theme: string;
    onEveryDaysChange: (value: number | null) => void;
    onThemeChange: (value: string) => void;
}

export function JukeboxSettings({
    everyDays,
    theme,
    onEveryDaysChange,
    onThemeChange,
}: JukeboxSettingsProps) {
    return (
        <div className="space-y-4">
            <RhythmSelect
                id="jukeboxEveryDays"
                label="New Jukebox"
                everyDays={everyDays}
                onChange={onEveryDaysChange}
            />
            <div className="space-y-1">
                <Label htmlFor="jukeboxTheme">Theme</Label>
                <Input
                    // Also shows what somebody else has saved since.
                    key={theme}
                    id="jukeboxTheme"
                    defaultValue={theme}
                    maxLength={40}
                    onBlur={({ target }) => {
                        const name = target.value.trim();
                        if (name) onThemeChange(name);
                        else target.value = theme;
                    }}
                />
                <p className="text-xs text-muted-foreground">Themes from packs come first.</p>
            </div>
        </div>
    );
}

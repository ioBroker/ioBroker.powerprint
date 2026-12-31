import React, { useEffect, useState } from 'react';
import { Avatar, Box, ToggleButton, Tooltip, Typography } from '@mui/material';
import {
    getIconLibraryName,
    getIconLibrarySvg,
    I18n,
    Icon,
    IconSelector,
    loadIconLibrary,
    type IconLibraryItem,
} from '@iobroker/gui-components';

/** Icons of the library of ioBroker for the guessed kinds of consumers */
const KIND_ICONS: Record<string, string> = {
    fridge: 'fridge',
    kettle: 'kettle',
    microwave: 'microwave',
    coffee: 'coffee-maker',
    oven: 'stove',
    washing: 'washing-machine',
    dryer: 'tumble-dryer',
    waterHeater: 'water-boiler',
    heatPump: 'heat-pump',
    evCharger: 'ev-station',
    pump: 'water-pump',
    light: 'lightbulb',
    vacuum: 'vacuum',
    heater: 'radiator',
};

const UNKNOWN_ICON = 'power-plug';

/** The most usual consumers, offered without opening the whole library */
const USUAL_ICONS = [
    'coffee-maker',
    'kettle',
    'microwave',
    'toaster',
    'stove',
    'fridge',
    'dishwasher',
    'washing-machine',
    'tumble-dryer',
    'iron',
    'vacuum',
    'hair-dryer',
    'water-boiler',
    'radiator',
    'air-conditioner',
    'fan',
    'water-pump',
    'lightbulb',
    'television',
    'laptop',
    'ev-station',
    UNKNOWN_ICON,
];

/** Categories of the library with consumers, the most probable first */
const CATEGORIES = ['appliances', 'media', 'climate', 'water', 'energy', 'lighting', 'garden'];

type Icons = Map<string, IconLibraryItem>;

/** The icon library. It is loaded once, null until then */
export function useIcons(): Icons | null {
    const [icons, setIcons] = useState<Icons | null>(null);
    useEffect(() => {
        let current = true;
        loadIconLibrary()
            .then(library => current && setIcons(new Map(library.icons.map(icon => [icon.id, icon]))))
            .catch((e: unknown) => console.error(`Cannot load the icons: ${String(e)}`));
        return () => {
            current = false;
        };
    }, []);
    return icons;
}

/** ID of the icon that fits to the name of a device, e.g. "Kettle in the kitchen" */
function findIcon(icons: Icons, name: string): string | undefined {
    const text = name.trim().toLowerCase();
    if (!text) {
        return undefined;
    }
    const kind = Object.keys(KIND_ICONS).find(key => I18n.t(`kind_${key}`).toLowerCase() === text);
    if (kind) {
        return KIND_ICONS[kind];
    }
    const language = I18n.getLanguage();
    let best: { id: string; category: number; length: number } | undefined;
    for (const icon of icons.values()) {
        const category = CATEGORIES.indexOf(icon.c);
        if (category < 0) {
            continue;
        }
        for (const label of [getIconLibraryName(icon, language), icon.n.en]) {
            const word = label.toLowerCase();
            // Chinese names have only a few characters
            const matches = word.length >= (language === 'zh-cn' ? 2 : 3) && text.includes(word);
            if (
                matches &&
                (!best || category < best.category || (category === best.category && word.length > best.length))
            ) {
                best = { id: icon.id, category, length: word.length };
            }
        }
    }
    return best?.id;
}

/** Icon as data URL for the first of the names that is known */
export function suggestIcon(icons: Icons | null, names: string[]): string | undefined {
    if (!icons) {
        return undefined;
    }
    const id = names.map(name => findIcon(icons, name)).find(Boolean) ?? UNKNOWN_ICON;
    const icon = icons.get(id);
    return icon && getIconLibrarySvg(icon);
}

/** Icon of a device: the chosen one, or one that fits to the name */
export function DeviceIcon(props: {
    icons: Icons | null;
    name: string;
    icon?: string;
    size?: number;
}): React.JSX.Element {
    const size = props.size ?? 24;
    const src = props.icon || suggestIcon(props.icons, [props.name]);
    return (
        <Box
            component="span"
            aria-hidden
            sx={{ display: 'inline-flex', width: size, height: size, flexShrink: 0 }}
        >
            {src ? (
                <Icon
                    src={src}
                    alt=""
                    style={{ width: size, height: size, objectFit: 'contain' }}
                />
            ) : null}
        </Box>
    );
}

/** Name of a device with its icon, e.g. for lists */
export function DeviceLabel(props: { icons: Icons | null; name: string; icon?: string }): React.JSX.Element {
    return (
        <Box
            component="span"
            sx={{ display: 'inline-flex', alignItems: 'center', gap: 1 }}
        >
            <DeviceIcon {...props} />
            {props.name}
        </Box>
    );
}

/** Big round icon at the beginning of a card */
export function IconBadge(props: { on?: boolean; children: React.ReactNode }): React.JSX.Element {
    return (
        <Avatar
            sx={{
                width: 48,
                height: 48,
                bgcolor: props.on ? 'success.main' : 'action.selected',
                color: props.on ? 'success.contrastText' : 'text.primary',
            }}
        >
            {props.children}
        </Avatar>
    );
}

/** Icon for the most probable kind of a candidate */
export function KindIcon(props: { icons: Icons | null; kinds: string[]; size?: number }): React.JSX.Element {
    const icon = props.icons?.get(KIND_ICONS[props.kinds[0]] ?? UNKNOWN_ICON);
    return (
        <DeviceIcon
            icons={props.icons}
            name=""
            icon={icon && getIconLibrarySvg(icon)}
            size={props.size}
        />
    );
}

/** Selection of an icon: the usual consumers at once and all others in the library */
export function IconChoice(props: {
    icons: Icons | null;
    value?: string;
    onChange: (icon: string) => void;
}): React.JSX.Element {
    const language = I18n.getLanguage();
    const usual = USUAL_ICONS.flatMap(id => props.icons?.get(id) ?? []).map(icon => ({
        id: icon.id,
        name: getIconLibraryName(icon, language),
        src: getIconLibrarySvg(icon),
    }));
    return (
        <Box>
            <Typography
                variant="caption"
                color="text.secondary"
            >
                {I18n.t('icon')}
            </Typography>
            <Box sx={{ display: 'flex', alignItems: 'flex-start', gap: 2, mt: 0.5 }}>
                <IconBadge>
                    <DeviceIcon
                        icons={props.icons}
                        name=""
                        icon={props.value}
                        size={30}
                    />
                </IconBadge>
                <Box sx={{ display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: 0.5 }}>
                    {usual.map(({ id, name, src }) => (
                        <Tooltip
                            key={id}
                            title={name}
                        >
                            <ToggleButton
                                value={id}
                                size="small"
                                color="primary"
                                aria-label={name}
                                selected={src === props.value}
                                onChange={() => props.onChange(src)}
                                sx={{ p: 0.75 }}
                            >
                                <DeviceIcon
                                    icons={props.icons}
                                    name={name}
                                    icon={src}
                                />
                            </ToggleButton>
                        </Tooltip>
                    ))}
                    <Tooltip title={I18n.t('all_icons')}>
                        <span>
                            <IconSelector
                                onlyDevices
                                t={I18n.t}
                                lang={language}
                                onSelect={icon => icon && props.onChange(icon)}
                            />
                        </span>
                    </Tooltip>
                </Box>
            </Box>
        </Box>
    );
}

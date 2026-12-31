const PREFIX = 'ziptosize-';

export function readSetting(name) {
    try {
        return localStorage.getItem(PREFIX + name);
    } catch {
        return null;
    }
}

export function writeSetting(name, value) {
    try {
        localStorage.setItem(PREFIX + name, value);
    } catch (error) {
        console.warn(`Failed to save setting ${name}:`, error);
    }
}

const { Plugin, MarkdownView, PluginSettingTab, Setting, moment } = require('obsidian');

const DEFAULT_SETTINGS = {
    dailyNoteFormat: 'D. MMMM YYYY',
    highlightActiveNoteDay: true,
    daysToShow: 14,
    countMode: 'words',
    displayMode: 'below',
    statsData: {
        counter: {}
    }
};

const COUNT_MODES = {
    WORDS: 'words',
    CHARACTERS: 'characters'
};

const DISPLAY_MODES = {
    BELOW: 'below',
    INLINE: 'inline'
};

const STATS_COLORS = {
    EMPTY: '#ebedf0',
    LEVEL_1: '#56d364',
    LEVEL_2: '#2da042',
    LEVEL_3: '#196c2e',
    LEVEL_4: '#023a16'
};

const CSS_CLASSES = {
    STATS_CONTAINER: 'stats-container',
    DAY_SQUARE: 'stat-day-square',
    ACTIVE_NOTE_DAY: 'is-active-note-day'
};

module.exports = class StatsPlugin extends Plugin {

    async onload() {
        await this.loadSettings();
        this.addSettingTab(new StatsSettingTab(this.app, this));

        this.setupEventListeners();

        this.app.workspace.onLayoutReady(async () => {
            await this.rebuildAndDisplay();
        });
    }

    setupEventListeners() {
        this.registerEvent(
            this.app.vault.on('modify', async (file) => {
                if (file.extension === 'md') {
                    await this.rebuildAndDisplay();
                }
            })
        );

        this.registerEvent(
            this.app.workspace.on('editor-change', (editor, view) => {
                this.handleInstantUpdate(editor, view);
            })
        );

        this.registerEvent(
            this.app.workspace.on('active-leaf-change', () => {
                this.updateStatsDisplay();
            })
        );
    }

    handleInstantUpdate(editor, view) {
        const file = view?.file;
        if (!file || !editor) return;

        const noteDate = moment(file.basename, this.settings.dailyNoteFormat, true);
        if (!noteDate.isValid()) return;

        const dateString = noteDate.format('YYYY-MM-DD');
        const content = editor.getValue();
        const count = this.calculateContentCount(content);

        this.settings.statsData.counter[dateString] = count;
        this.updateStatsDisplay();
    }

    calculateContentCount(content) {
        if (!content) return 0;

        return this.settings.countMode === COUNT_MODES.CHARACTERS
            ? content.length
            : content.split(/\s+/).filter(Boolean).length;
    }

    onunload() {
        this.removeAllStatsContainers();
    }

    removeAllStatsContainers() {
        document.querySelectorAll(`.${CSS_CLASSES.STATS_CONTAINER}`).forEach(el => el.remove());
    }

    async loadSettings() {
        this.settings = Object.assign({}, DEFAULT_SETTINGS, await this.loadData());
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }

    async rebuildAndDisplay() {
        await this.calculateVaultStats();
        this.updateStatsDisplay();
    }

    async calculateVaultStats() {
        const newCounter = {};
        const markdownFiles = this.app.vault.getMarkdownFiles();

        for (const file of markdownFiles) {
            const noteDate = moment(file.basename, this.settings.dailyNoteFormat, true);

            if (noteDate.isValid()) {
                const dateString = noteDate.format('YYYY-MM-DD');

                try {
                    const content = await this.app.vault.cachedRead(file);
                    const count = this.calculateContentCount(content);
                    newCounter[dateString] = count;
                } catch (error) {
                    console.warn(`Failed to read file ${file.path}:`, error);
                }
            }
        }

        this.settings.statsData.counter = newCounter;
        await this.saveSettings();
    }

    updateStatsDisplay() {
        const activeView = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!activeView) return;

        this.removeExistingStatsContainer(activeView);

        const statsContainer = this.createStatsContainer();
        this.attachStatsContainer(activeView, statsContainer);

        const visibleDaysData = this.getVisibleDaysData();
        const colorThresholds = this.calculateColorThresholds(visibleDaysData);

        this.renderDaySquares(statsContainer, visibleDaysData, colorThresholds, activeView);
    }

    removeExistingStatsContainer(activeView) {
        activeView.containerEl.querySelector(`.${CSS_CLASSES.STATS_CONTAINER}`)?.remove();
    }

    createStatsContainer() {
        const container = document.createElement('div');
        container.className = CSS_CLASSES.STATS_CONTAINER;
        return container;
    }

    attachStatsContainer(activeView, statsContainer) {
        if (this.settings.displayMode === DISPLAY_MODES.INLINE) {
            const titleContainer = activeView.containerEl.querySelector('.view-header-title-container');
            titleContainer?.appendChild(statsContainer);
        } else {
            const viewContent = activeView.contentEl;
            viewContent.parentElement?.insertBefore(statsContainer, viewContent);
        }
    }

    getVisibleDaysData() {
        const counter = this.settings.statsData.counter;
        const daysCount = Math.max(1, this.settings.daysToShow || 14);
        const visibleDaysData = [];

        for (let i = daysCount - 1; i >= 0; i--) {
            const date = moment().subtract(i, 'days');
            const dateString = date.format('YYYY-MM-DD');
            const count = counter[dateString] || 0;

            visibleDaysData.push({ date, dateString, count });
        }

        return visibleDaysData;
    }

    calculateColorThresholds(visibleDaysData) {
        const countsForThresholds = visibleDaysData
            .filter(dayData => dayData.count > 0 && !dayData.date.isSame(moment(), 'day'))
            .map(dayData => dayData.count)
            .sort((a, b) => a - b);

        return {
            q1: this.getQuartile(countsForThresholds, 0.25),
            q2: this.getQuartile(countsForThresholds, 0.50),
            q3: this.getQuartile(countsForThresholds, 0.75)
        };
    }

    getQuartile(sortedArray, quartile) {
        if (sortedArray.length === 0) return 0;

        const position = (sortedArray.length - 1) * quartile;
        const lowerIndex = Math.floor(position);
        const upperIndex = Math.ceil(position);
        const weight = position % 1;

        if (upperIndex >= sortedArray.length) {
            return sortedArray[lowerIndex];
        }

        return sortedArray[lowerIndex] * (1 - weight) + sortedArray[upperIndex] * weight;
    }

    renderDaySquares(container, visibleDaysData, colorThresholds, activeView) {
        visibleDaysData.forEach(dayData => {
            const daySquare = this.createDaySquare(dayData, colorThresholds);

            if (this.shouldHighlightDay(activeView, dayData)) {
                daySquare.classList.add(CSS_CLASSES.ACTIVE_NOTE_DAY);
            }

            container.appendChild(daySquare);
        });
    }

    createDaySquare(dayData, colorThresholds) {
        const daySquare = document.createElement('div');
        daySquare.className = CSS_CLASSES.DAY_SQUARE;
        daySquare.style.backgroundColor = this.getColorForCount(dayData.count, colorThresholds);
        daySquare.title = `${dayData.date.format('MMM D, YYYY')}: ${dayData.count} ${this.settings.countMode}`;

        return daySquare;
    }

    shouldHighlightDay(activeView, dayData) {
        if (!this.settings.highlightActiveNoteDay || !activeView.file) {
            return false;
        }

        const fileDate = moment(activeView.file.basename, this.settings.dailyNoteFormat, true);
        return fileDate.isValid() && fileDate.isSame(dayData.date, 'day');
    }

    getColorForCount(count, thresholds) {
        if (count === 0) return STATS_COLORS.EMPTY;
        if (!thresholds.q1) return STATS_COLORS.LEVEL_1;

        if (count > thresholds.q3) return STATS_COLORS.LEVEL_4;
        if (count > thresholds.q2) return STATS_COLORS.LEVEL_3;
        if (count > thresholds.q1) return STATS_COLORS.LEVEL_2;

        return STATS_COLORS.LEVEL_1;
    }
};

class StatsSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();

        this.addDisplayModeSetting(containerEl);
        this.addCountModeSetting(containerEl);
        this.addDaysToShowSetting(containerEl);
        this.addDateFormatSetting(containerEl);
        this.addHighlightSetting(containerEl);
    }

    addDisplayModeSetting(containerEl) {
        new Setting(containerEl)
            .setName('Display mode')
            .setDesc('Choose where to display the activity stats.')
            .addDropdown(dropdown => dropdown
                .addOption(DISPLAY_MODES.BELOW, 'Below title')
                .addOption(DISPLAY_MODES.INLINE, 'Inline with title')
                .setValue(this.plugin.settings.displayMode)
                .onChange(async (value) => {
                    this.plugin.settings.displayMode = value;
                    await this.plugin.saveSettings();
                    this.plugin.updateStatsDisplay();
                }));
    }

    addCountModeSetting(containerEl) {
        new Setting(containerEl)
            .setName('Metric to count')
            .setDesc('Choose what to count for activity stats.')
            .addDropdown(dropdown => dropdown
                .addOption(COUNT_MODES.WORDS, 'Words')
                .addOption(COUNT_MODES.CHARACTERS, 'Characters')
                .setValue(this.plugin.settings.countMode)
                .onChange(async (value) => {
                    this.plugin.settings.countMode = value;
                    await this.plugin.saveSettings();
                    await this.plugin.rebuildAndDisplay();
                }));
    }

    addDaysToShowSetting(containerEl) {
        new Setting(containerEl)
            .setName('Number of days to display')
            .setDesc('How many activity squares to show (minimum 1).')
            .addText(text => text
                .setPlaceholder('14')
                .setValue(this.plugin.settings.daysToShow.toString())
                .onChange(async (value) => {
                    const numValue = Math.max(1, parseInt(value) || 14);
                    this.plugin.settings.daysToShow = numValue;
                    await this.plugin.saveSettings();
                    this.plugin.updateStatsDisplay();
                }));
    }

    addDateFormatSetting(containerEl) {
        new Setting(containerEl)
            .setName('Daily note date format')
            .setDesc('The format for parsing daily note filenames. The language of the month must match your Obsidian interface language.')
            .addText(text => text
                .setPlaceholder('D. MMMM YYYY')
                .setValue(this.plugin.settings.dailyNoteFormat)
                .onChange(async (value) => {
                    this.plugin.settings.dailyNoteFormat = value || 'D. MMMM YYYY';
                    await this.plugin.saveSettings();
                    await this.plugin.rebuildAndDisplay();
                }));
    }

    addHighlightSetting(containerEl) {
        new Setting(containerEl)
            .setName('Highlight active note\'s day')
            .setDesc('Add a white border to the square corresponding to the currently open note\'s date.')
            .addToggle(toggle => toggle
                .setValue(this.plugin.settings.highlightActiveNoteDay)
                .onChange(async (value) => {
                    this.plugin.settings.highlightActiveNoteDay = value;
                    await this.plugin.saveSettings();
                    this.plugin.updateStatsDisplay();
                }));
    }
}

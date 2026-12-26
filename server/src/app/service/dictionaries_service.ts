import * as fs from 'fs';
import * as path from 'path';
import { ErrorCode } from '../../api/api_error';
import { DictionaryDescription } from '../../api/dictionary_description';
import { assert } from '../../core/assert';
import { bindClass } from '../../core/bind_class';
import { createGameError } from '../../core/create_game_error';
import { Logecom } from '../../core/logecom/logecom';
import { OnApplicationInit } from '../../core/on_application_init';
import { Dictionary } from '../../model/dictionary';
import { LocalDictionaryImpl } from '../../model/local_dictionary_impl';
import { appRoot } from '../../root';

/**
 * Loads and serves word dictionaries (yaml files in data/).
 * Extracted from the old GamesService — rooms only consume dictionaries.
 */
export class DictionariesService implements OnApplicationInit {
    private readonly logger = Logecom.createLogger(DictionariesService.name);
    private readonly dictionaries: Dictionary[] = [];

    /**
     * @param dataDir dictionary source; defaults to the production
     *     `dist/data`. Injectable for tests (fixture dictionaries).
     */
    constructor(private readonly dataDir: string = path.join(appRoot, '../data')) {
        bindClass(this);
    }

    async init() {
        this.loadDictionaries();
    }

    getDictionaries(): DictionaryDescription[] {
        return this.dictionaries.map(dic => <DictionaryDescription>{
            name: dic.name,
            description: dic.description,
            warning: dic.warning,
            words_example: dic.getRandomWords(5)
        });
    }

    get dictionaryCount() {
        return this.dictionaries.length;
    }

    getRandomWords(dictionaryId: number, count: number): string[] {
        const dictionary = this.dictionaries[dictionaryId];
        assert.found(dictionary, createGameError(ErrorCode.DictionaryNotFound));
        return dictionary.getRandomWords(count);
    }

    private loadDictionaries() {
        const files = fs.readdirSync(this.dataDir).filter(value => value.split('.').pop() == 'yaml').sort();
        this.logger.info('Loading dictionaries from ' + this.dataDir);

        if (files.length == 0)
            this.logger.error('No dictionaries found in ' + this.dataDir);

        for (const fileName of files) {
            const dict = new LocalDictionaryImpl(path.join(this.dataDir, fileName));
            this.dictionaries.push(dict);
            this.logger.info(`  - ${fileName}: ${dict.name} (${dict.dictionary.length})`);
        }
    }
}
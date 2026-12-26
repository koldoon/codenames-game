module.exports = {
    parser: '@typescript-eslint/parser',

    parserOptions: {
        sourceType: 'module'
    },

    plugins: ['@typescript-eslint'],

    extends: [
        'plugin:@typescript-eslint/recommended',
        'prettier'
    ],

    root: true,

    env: {
        node: true,
        jest: true
    },

    rules: {
        '@typescript-eslint/explicit-function-return-type': 'off',
        '@typescript-eslint/no-explicit-any':               'off',
        '@typescript-eslint/consistent-type-assertions':    'off',
        '@typescript-eslint/no-non-null-assertion':         'off',
        // Кодосная база сознательно использует TS-неймспейсы как модульный паттерн
        // (`export module X` + `import x = X.x`): generate_id, serialization,
        // assert, request_id_middleware. Перевод на ES-модули — отдельная задача.
        '@typescript-eslint/no-namespace': 'off',
        // Аргументы с подчёркиванием в начале — намеренно неиспользуемые
        // (сигнатуры express и legacy-код): errors_controller, frontend_controller.
        '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }]
    },

    overrides: [
        {
            // serialization.ts — легаси-файл с намеренными @ts-ignore по всему
            // файлу (динамический доступ к свойствам при extraction). Замена на
            // @ts-expect-error бессмысленна для файла, который не переписывается.
            files: ['src/core/serialization.ts'],
            rules: {
                '@typescript-eslint/ban-ts-comment': 'off'
            }
        }
    ]
};
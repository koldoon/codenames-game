// Конфигурация модульных тестов (Angular 9 / @angular-devkit/build-angular:karma).
//
// Локально:            npm test               (открытый Chrome, watch)
// Локально без окна:   npx ng test --watch=false --browsers=ChromeHeadlessNoSandbox
// CI / контейнеры:     npm run test:ci        (то же, headless)
//
// См. docs/technical/13-testing.md §13.3.
module.exports = function (config) {
  config.set({
    basePath: '',
    frameworks: ['jasmine', '@angular-devkit/build-angular'],
    plugins: [
      require('karma-jasmine'),
      require('karma-chrome-launcher'),
      require('karma-jasmine-html-reporter'),
      require('karma-coverage-istanbul-reporter'),
      require('@angular-devkit/build-angular/plugins/karma')
    ],
    client: {
      clearContext: false // leave Jasmine Spec Runner output visible in the browser
    },
    // Консоль браузера — в файл (диагностика подключений/ошибок клиента)
    browserConsoleLogOptions: {
      level: 'debug',
      format: '%b %T: %m',
      path: '/tmp/karma-browser-console.log'
    },
    coverageIstanbulReporter: {
      dir: require('path').join(__dirname, '../coverage/frontend'),
      reports: ['html', 'lcovonly', 'text-summary'],
      fixWebpackSourcePaths: true
    },
    reporters: ['progress', 'kjhtml'],
    port: 9876,
    colors: true,
    logLevel: config.LOG_INFO,
    autoWatch: true,
    browsers: ['Chrome'],
    customLaunchers: {
      // CI и контейнеры: headless, без sandbox и без GPU, отдельный /dev/shm.
      // ВАЖНО: не добавлять свой --user-data-dir — karma-chrome-launcher сам
      // создаёт свежий temp-профиль на каждый запуск. Фиксированный профиль
      // переживает релизы и хранит старый HTTP-кеш (etag у socket.io — версия
      // пакета, а не содержимого бандла → после смены версии отдаётся
      // устаревший клиент из кеша).
      ChromeHeadlessNoSandbox: {
        base: 'ChromeHeadless',
        flags: [
          '--no-sandbox',
          '--disable-gpu',
          '--disable-dev-shm-usage'
        ]
      }
    },
    restartOnFileChange: true
  });
};
import { PageStartComponent } from './page-start.component';

/**
 * Модульные тесты PageStartComponent — стартовая страница
 * (создание игры, правила).
 */
describe('PageStartComponent', () => {
    let navigation: any;
    let component: PageStartComponent;

    beforeEach(() => {
        navigation = {
            toNewRoom: jasmine.createSpy('toNewRoom'),
            toRules: jasmine.createSpy('toRules')
        };
        component = new PageStartComponent(<any>navigation);
    });

    it('onCreateGameClick — навигация к созданию комнаты', () => {
        component.onCreateGameClick();
        expect(navigation.toNewRoom).toHaveBeenCalled();
    });

    it('onRulesClick — навигация к правилам', () => {
        component.onRulesClick();
        expect(navigation.toRules).toHaveBeenCalled();
    });
});
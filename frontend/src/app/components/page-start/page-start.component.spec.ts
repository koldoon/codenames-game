import { TestBed } from '@angular/core/testing';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';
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
        // inject()-зависимости резолвятся из контекста инъекции тестового
        // модуля; шаблон не рендерится (уровень ручной/E2E проверки)
        TestBed.configureTestingModule({
            providers: [{ provide: AppRoutingNavigationService, useValue: navigation }]
        });
        component = TestBed.runInInjectionContext(() => new PageStartComponent());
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
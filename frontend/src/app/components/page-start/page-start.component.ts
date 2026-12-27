import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { AppRoutingNavigationService } from '../../app-routing-navigation.service';

@Component({
    selector: 'app-start',
    templateUrl: './page-start.component.html',
    styleUrls: ['./page-start.component.scss'],
    changeDetection: ChangeDetectionStrategy.OnPush,
    standalone: false
})
export class PageStartComponent {
    private navigation = inject(AppRoutingNavigationService);

    onCreateGameClick() {
        this.navigation.toNewRoom();
    }

    onRulesClick() {
        this.navigation.toRules();
    }
}

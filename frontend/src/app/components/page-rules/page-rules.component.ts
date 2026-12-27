import { Location } from '@angular/common';
import { Component, inject } from '@angular/core';

@Component({
    selector: 'app-page-rules',
    templateUrl: './page-rules.component.html',
    styleUrls: ['./page-rules.component.scss'],
    standalone: false
})
export class PageRulesComponent {
    private location = inject(Location);

    onBackClick() {
        this.location.back();
    }
}

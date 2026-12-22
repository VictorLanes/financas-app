package com.victorlanes.financas.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import com.victorlanes.financas.R;

/** Widget "Orçamento do mês": gasto x limite e as categorias mais apertadas. */
public class BudgetWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        updateWidgets(c, m, ids);
    }

    static void updateWidgets(Context c, AppWidgetManager m, int[] ids) {
        WidgetStore.Data d = WidgetStore.load(c);
        int[] rows = {R.id.bud_r1, R.id.bud_r2, R.id.bud_r3};
        int[] names = {R.id.bud_n1, R.id.bud_n2, R.id.bud_n3};
        int[] pcts = {R.id.bud_p1, R.id.bud_p2, R.id.bud_p3};
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_budget);
            if (!d.ok || d.budLimit <= 0) {
                v.setTextViewText(R.id.bud_value, d.ok ? "Sem orçamentos" : "Abra o app");
                v.setTextViewText(R.id.bud_sub, "Defina limites em Mais › Orçamentos");
                v.setProgressBar(R.id.bud_prog, 100, 0, false);
                for (int r : rows) v.setViewVisibility(r, View.GONE);
            } else {
                int pct = (int) Math.round(d.budSpent / d.budLimit * 100);
                v.setTextViewText(R.id.bud_value, WidgetStore.money(d.budSpent, d.hide));
                v.setTextViewText(R.id.bud_sub, "de " + WidgetStore.money(d.budLimit, d.hide) + " · " + pct + "%");
                v.setProgressBar(R.id.bud_prog, 100, Math.min(100, pct), false);
                v.setTextColor(R.id.bud_value, pct > 100 ? 0xFFDC2626 : c.getResources().getColor(R.color.widget_text, null));
                for (int i = 0; i < rows.length; i++) {
                    if (i < d.budTop.size()) {
                        int p = d.budPct.get(i);
                        v.setViewVisibility(rows[i], View.VISIBLE);
                        v.setTextViewText(names[i], d.budTop.get(i));
                        v.setTextViewText(pcts[i], p + "%");
                        v.setTextColor(pcts[i], p > 100 ? 0xFFDC2626 : p > 80 ? 0xFFD97706 : 0xFF16A34A);
                    } else v.setViewVisibility(rows[i], View.GONE);
                }
            }
            v.setOnClickPendingIntent(R.id.widget_root, Widgets.open(c, "financas://orcamentos", 11));
            m.updateAppWidget(id, v);
        }
    }
}

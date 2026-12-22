package com.victorlanes.financas.widget;

import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.Context;
import android.view.View;
import android.widget.RemoteViews;

import com.victorlanes.financas.R;

/** Widget "Fatura do cartão": fatura atual, vencimento e limite disponível. */
public class CardWidget extends AppWidgetProvider {
    @Override
    public void onUpdate(Context c, AppWidgetManager m, int[] ids) {
        updateWidgets(c, m, ids);
    }

    static void updateWidgets(Context c, AppWidgetManager m, int[] ids) {
        WidgetStore.Data d = WidgetStore.load(c);
        int[] rows = {R.id.cc_r1, R.id.cc_r2, R.id.cc_r3};
        int[] dots = {R.id.cc_d1, R.id.cc_d2, R.id.cc_d3};
        int[] names = {R.id.cc_n1, R.id.cc_n2, R.id.cc_n3};
        int[] subs = {R.id.cc_s1, R.id.cc_s2, R.id.cc_s3};
        int[] vals = {R.id.cc_v1, R.id.cc_v2, R.id.cc_v3};
        for (int id : ids) {
            RemoteViews v = new RemoteViews(c.getPackageName(), R.layout.widget_card);
            boolean vazio = !d.ok || d.cards.isEmpty();
            v.setViewVisibility(R.id.cc_empty, vazio ? View.VISIBLE : View.GONE);
            v.setTextViewText(R.id.cc_empty, d.ok ? "Nenhum cartão cadastrado" : "Abra o app");
            for (int i = 0; i < rows.length; i++) {
                if (!vazio && i < d.cards.size()) {
                    WidgetStore.Card k = d.cards.get(i);
                    v.setViewVisibility(rows[i], View.VISIBLE);
                    v.setInt(dots[i], "setColorFilter", k.color);
                    v.setTextViewText(names[i], k.name);
                    String due = k.due != null && k.due.length() >= 10 ? WidgetStore.dueLabel(k.due) : "";
                    v.setTextViewText(subs[i], due + (k.limit > 0 ? " · livre " + WidgetStore.money(k.avail, d.hide) : ""));
                    v.setTextViewText(vals[i], WidgetStore.money(k.total, d.hide));
                } else v.setViewVisibility(rows[i], View.GONE);
            }
            v.setOnClickPendingIntent(R.id.widget_root, Widgets.open(c, "financas://cartoes", 14));
            m.updateAppWidget(id, v);
        }
    }
}

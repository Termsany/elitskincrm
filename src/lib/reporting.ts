export type ReportType = "visits" | "products" | "samples" | "sampleDoctors" | "sales";

type ReportColumn = { key: string; label: string };
export function reportDefinition(type: ReportType): { source: "visits"|"products"|"samples"|"sampleDoctors"|"sales"; columns: ReportColumn[] } {
  const definitions: Record<ReportType,{ source: "visits"|"products"|"samples"|"sampleDoctors"|"sales"; columns: ReportColumn[] }> = {
    visits:{source:"visits",columns:[{key:"visited_at",label:"التاريخ"},{key:"rep_name",label:"المندوب"},{key:"doctor_name",label:"الطبيب"},{key:"clinic_name",label:"العيادة"},{key:"city",label:"المدينة"},{key:"status",label:"الحالة"},{key:"presented_products",label:"شرح المنتجات ورد الفعل"},{key:"samples",label:"العينات"},{key:"sample_products",label:"منتجات العينات"},{key:"orders",label:"الطلبيات"},{key:"order_products",label:"منتجات الطلبيات"},{key:"notes",label:"الملاحظات"}]},
    products:{source:"products",columns:[{key:"product_name",label:"المنتج"},{key:"presented",label:"تم شرحه"},{key:"interested",label:"مهتم"},{key:"neutral",label:"محايد"},{key:"not_interested",label:"غير مهتم"},{key:"visits",label:"الزيارات"},{key:"reps",label:"المناديب"},{key:"doctors",label:"الأطباء"},{key:"samples",label:"العينات"},{key:"orders",label:"الطلبيات"},{key:"last_activity",label:"آخر نشاط"}]},
    samples:{source:"samples",columns:[{key:"visited_at",label:"التاريخ"},{key:"rep_name",label:"المندوب"},{key:"doctor_name",label:"الطبيب"},{key:"clinic_name",label:"العيادة"},{key:"city",label:"المدينة"},{key:"product_name",label:"المنتج"},{key:"quantity",label:"الكمية"},{key:"sample_purpose",label:"الغرض"}]},
    sampleDoctors:{source:"sampleDoctors",columns:[{key:"doctor_name",label:"الطبيب"},{key:"clinic_name",label:"العيادة"},{key:"city",label:"المدينة"},{key:"sample_visits",label:"زيارات العينات"},{key:"samples",label:"إجمالي العينات"},{key:"products",label:"المنتجات"},{key:"reps",label:"المناديب"},{key:"last_sample",label:"آخر عينة"}]},
    sales:{source:"sales",columns:[{key:"rep_name",label:"المندوب"},{key:"annual_sales_target",label:"الهدف السنوي"},{key:"achieved",label:"المبيعات المحققة"},{key:"remaining",label:"المتبقي"}]},
  };
  return definitions[type];
}

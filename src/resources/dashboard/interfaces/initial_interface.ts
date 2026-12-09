import { StocksService } from '../../stocks/stock.service';

export interface Dashboard {
  title: string;
}

export type WarehouseDashboardSection = DashboardSection & {
  stock_by_unit: Awaited<ReturnType<StocksService['getTotalStockByUnit']>>;
};

export interface DashboardResponse {
  inventory: DashboardSection;
  procurement: DashboardSection;
  warehouse: WarehouseDashboardSection;
}

export interface DashboardSection extends Dashboard {
  cards: DashboardCard[];
}

export interface DashboardCard extends Dashboard {
  id: string;

  value: number | string;

  subtitle?: string;

  severity?: 'success' | 'warning' | 'danger' | 'info';

  icon?: string;

  action?: DashboardAction;
}

export interface DashboardAction {
  label: string;
  url: string;
}

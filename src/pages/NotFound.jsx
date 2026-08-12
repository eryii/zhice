import { useNavigate, useLocation } from 'react-router-dom';
import { Result, Button, Space } from 'antd';

export default function NotFound() {
  const nav = useNavigate();
  const loc = useLocation();
  return (
    <Result
      status="404"
      title="页面不存在"
      subTitle={<span className="mono">{loc.pathname}</span>}
      extra={(
        <Space>
          <Button type="primary" onClick={() => nav('/dashboard')}>返回驾驶舱</Button>
          <Button onClick={() => nav(-1)}>回上一页</Button>
        </Space>
      )}
    />
  );
}

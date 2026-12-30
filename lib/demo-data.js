export const demoShipments = {
  SF1001: {
    tracking: 'SF1001', order: '#1048', courier: 'PostEx', city: 'Karachi',
    status: 'Out for delivery', tone: 'success', eta: 'Today · 4–6 PM', progress: 78,
    timeline: [
      { title: 'Out for delivery', time: 'Today · 2:15 PM' },
      { title: 'Arrived at Karachi hub', time: 'Today · 9:40 AM' },
      { title: 'Departed warehouse', time: 'Yesterday · 6:20 PM' },
      { title: 'Shipment booked', time: '2 days ago' }
    ]
  },
  SF1002: {
    tracking: 'SF1002', order: '#1051', courier: 'PostEx', city: 'Hyderabad',
    status: 'Delayed', tone: 'warning', eta: 'New ETA · Tomorrow', progress: 46,
    timeline: [
      { title: 'Delay detected at hub', time: 'Today · 11:05 AM' },
      { title: 'Arrived at Hyderabad hub', time: 'Yesterday · 8:30 PM' },
      { title: 'Departed warehouse', time: '2 days ago' },
      { title: 'Shipment booked', time: '3 days ago' }
    ]
  },
  SF1003: {
    tracking: 'SF1003', order: '#1039', courier: 'Rocket Courier', city: 'Lahore',
    status: 'Delivered', tone: 'success', eta: 'Delivered · Yesterday', progress: 100,
    timeline: [
      { title: 'Delivered to customer', time: 'Yesterday · 3:45 PM' },
      { title: 'Out for delivery', time: 'Yesterday · 10:10 AM' },
      { title: 'Arrived at Lahore hub', time: '2 days ago' },
      { title: 'Shipment booked', time: '3 days ago' }
    ]
  }
};
